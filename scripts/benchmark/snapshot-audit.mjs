import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DUMMY_GROUND_SLAM_SECONDS, PROJECTILE_CONFIG } from '../../src/shared/combat.ts';
import { parseServerMessage } from '../../src/shared/protocol.ts';
import { decodeServerFrame, packSnapshot } from '../../src/shared/snapshotCodec.ts';
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';

const bytes = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const eventFields = ['combatEvents', 'counterattackEvents', 'parryEvents', 'projectileEvents'];
const entityFields = ['p', 'q'];

function composition(snapshot, total) {
  const counts = {};
  const strings = new Set();
  let repeatedStrings = 0;
  let repeatedKeys = 0;
  const keys = new Set();
  function add(group, size) {
    counts[group] = (counts[group] ?? 0) + size;
  }
  function field(key, value, group) {
    const keyBytes = bytes(key) + 1;
    add('propertyNamesAndColons', keyBytes);
    if (keys.has(key)) repeatedKeys += keyBytes;
    keys.add(key);
    if (value !== null && typeof value === 'object') {
      for (const [child, item] of Object.entries(value)) field(child, item, group);
    } else {
      const size = bytes(value);
      add(group, size);
      if (typeof value === 'string') {
        if (strings.has(value)) repeatedStrings += size;
        strings.add(value);
      }
    }
  }
  function groupFor(section, key) {
    if (section === 'players') {
      if (['x', 'y', 'z'].includes(key)) return 'playerPosition';
      if (['facingAngle', 'state', 'dashing'].includes(key)) return 'playerMovement';
      if (['hp', 'maxHp'].includes(key)) return 'playerHealth';
      return ({
        id: 'playerId', lastProcessedSeq: 'playerSequence', attack: 'playerAttack',
        reaction: 'playerReaction', parry: 'playerParry', casting: 'playerCasting',
      })[key];
    }
    if (section === 'projectiles') {
      return ({ id: 'projectileId', ownerId: 'projectileOwner' })[key] ?? 'projectileMotion';
    }
    return section === 'dummy' ? 'dummyState' : 'eventState';
  }
  for (const [section, value] of Object.entries(snapshot)) {
    if (['players', 'projectiles', 'dummy', ...eventFields].includes(section)) {
      add('propertyNamesAndColons', bytes(section) + 1);
      for (const entry of Array.isArray(value) ? value : [value]) {
        for (const [key, item] of Object.entries(entry)) {
          if (section === 'players' && key === 'attack' && item.stage !== undefined) {
            const { stage, ...other } = item;
            field(key, other, 'playerAttack');
            field('stage', stage, 'playerComboStage');
          } else field(key, item, groupFor(section, key));
        }
      }
    } else field(section, value, ({
      version: 'protocolVersion', tick: 'tickAndTime', serverTime: 'tickAndTime',
    })[section] ?? 'envelopeValues');
  }
  add('commasBracketsAndBraces', total - Object.values(counts).reduce((sum, value) => sum + value, 0));
  return { counts, repeatedKeys, repeatedStrings };
}

function deltaBetween(previous, current, churn) {
  const delta = { v: current.v, t: 'd', b: previous.k, k: current.k, s: current.s };
  for (const key of entityFields) {
    const before = new Map(previous[key].map((row) => [row[0], row]));
    const created = [], changes = [];
    for (const row of current[key]) {
      const old = before.get(row[0]);
      if (!old) created.push(row);
      else {
        before.delete(row[0]);
        const fields = {};
        for (let column = 1; column < row.length; column++) {
          if (!isDeepStrictEqual(row[column], old[column])) fields[column] = row[column];
        }
        const fieldCount = Object.keys(fields).length;
        if (fieldCount) changes.push([row[0], fields]);
        churn[key].fields += fieldCount;
      }
    }
    const removed = [...before.keys()];
    churn[key].created += created.length;
    churn[key].removed += removed.length;
    churn[key].changed += changes.length;
    if (created.length || changes.length || removed.length) delta[key] = [created, changes, removed];
  }
  if (!isDeepStrictEqual(current.d, previous.d)) {
    delta.d = current.d;
    churn.dummy++;
  }
  for (const key of ['h', 'c', 'r', 'i']) if (current[key]) delta[key] = current[key];
  return delta;
}

function reconstruct(previous, delta) {
  const { b, ...fields } = delta;
  if (b !== previous.k) throw new Error('Delta prototype baseline mismatch');
  const current = { ...fields, t: previous.t, m: previous.m, d: fields.d ?? previous.d };
  for (const key of entityFields) {
    if (!delta[key]) {
      current[key] = previous[key];
      continue;
    }
    const [created, changes, removed] = delta[key];
    const rows = new Map(previous[key].map((row) => [row[0], row]));
    for (const id of removed) rows.delete(id);
    for (const [id, fields] of changes) {
      const row = [...rows.get(id)];
      for (const [column, value] of Object.entries(fields)) row[column] = value;
      rows.set(id, row);
    }
    for (const row of created) rows.set(row[0], row);
    current[key] = [...rows.values()];
  }
  return current;
}

function quantized(wire, errors) {
  const result = structuredClone(wire);
  function round(row, column, precision, group, valid = () => true) {
    const value = row[column];
    if (typeof value !== 'number') return;
    const rounded = Math.round(value * precision) / precision;
    if (!valid(rounded)) return;
    errors[group].add(Math.abs(value - rounded));
    row[column] = rounded;
  }
  const angle = (row, column) => round(row, column, 10000, 'angle', (n) => Math.abs(n) <= Math.PI);
  const position = (row, columns) => columns.forEach((column) => round(row, column, 100, 'position'));
  for (const row of result.p) {
    position(row, [1, 2, 6]);
    angle(row, 3);
  }
  if (result.d) {
    position(result.d, [1, 2, 3]);
    angle(result.d, 7);
    round(result.d, 9, 10000, 'timer', (n) => n > 0 && n <= DUMMY_GROUND_SLAM_SECONDS);
  }
  for (const row of result.q) {
    position(row, [2, 3, 4]);
    angle(row, 5);
    round(row, 6, 10000, 'timer', (n) => n > 0 && n <= PROJECTILE_CONFIG.lifetime);
  }
  for (const key of ['h', 'c', 'r', 'i']) {
    for (const row of result[key] ?? []) position(row, key === 'i' ? [4, 5, 8] : [4, 5]);
  }
  return result;
}

function audit(trace) {
  const sizes = {
    legacy: new Samples(), compact: new Samples(), quantized: new Samples(), ownerIndex: new Samples(), delta: new Samples(),
    legacyProjectiles: new Samples(), compactProjectiles: new Samples(), legacyEvents: new Samples(), compactEvents: new Samples(),
  };
  const timing = { deltaEncode: new Samples(), deltaDecode: new Samples() };
  const errors = { position: new Samples(), angle: new Samples(), timer: new Samples() };
  const entityChurn = () => ({ created: 0, removed: 0, changed: 0, fields: 0 });
  const churn = { p: entityChurn(), q: entityChurn(), dummy: 0 };
  let peak;
  let previous;
  let repeatedKeys = 0, repeatedStrings = 0;
  const totals = {};
  for (const raw of trace) {
    const snapshot = parseServerMessage(raw);
    if (snapshot?.type !== 'snapshot') throw new Error('Expected a validated legacy snapshot trace');
    const legacy = JSON.parse(raw);
    const wire = packSnapshot(snapshot);
    const packed = JSON.stringify(wire);
    const current = JSON.parse(packed);
    const decoded = decodeServerFrame(packed, true);
    if (!isDeepStrictEqual(JSON.parse(JSON.stringify(decoded)), legacy)) throw new Error('Lossless codec mismatch');
    const size = Buffer.byteLength(raw, 'utf8');
    const groups = composition(legacy, size);
    repeatedKeys += groups.repeatedKeys;
    repeatedStrings += groups.repeatedStrings;
    for (const [key, value] of Object.entries(groups.counts)) totals[key] = (totals[key] ?? 0) + value;
    if (!peak || snapshot.projectiles.length > peak.projectiles ||
      (snapshot.projectiles.length === peak.projectiles && size > peak.legacy)) {
      peak = { tick: snapshot.tick, projectiles: snapshot.projectiles.length, legacy: size, compact: Buffer.byteLength(packed), ...groups };
    }
    sizes.legacy.add(size);
    sizes.compact.add(Buffer.byteLength(packed));
    sizes.legacyProjectiles.add(bytes(legacy.projectiles));
    sizes.compactProjectiles.add(bytes(current.q));
    sizes.legacyEvents.add(eventFields.reduce((sum, key) => sum + (legacy[key] ? bytes(legacy[key]) : 0), 0));
    sizes.compactEvents.add(['h', 'c', 'r', 'i'].reduce((sum, key) => sum + (current[key] ? bytes(current[key]) : 0), 0));
    const quant = JSON.stringify(quantized(current, errors));
    if (!decodeServerFrame(quant, true)) throw new Error('Quantization prototype failed canonical validation');
    sizes.quantized.add(Buffer.byteLength(quant));
    const ownerIndex = new Map(current.p.map(([id], index) => [id, index]));
    sizes.ownerIndex.add(bytes({ ...current, q: current.q.map(([id, owner, ...rest]) => [id, ownerIndex.get(owner), ...rest]) }));
    if (previous) {
      const start = performance.now();
      const delta = JSON.stringify(deltaBetween(previous, current, churn));
      timing.deltaEncode.add(performance.now() - start);
      sizes.delta.add(Buffer.byteLength(delta));
      const beforeDecode = performance.now();
      const rebuilt = reconstruct(previous, JSON.parse(delta));
      timing.deltaDecode.add(performance.now() - beforeDecode);
      if (!isDeepStrictEqual(rebuilt, current)) throw new Error('Delta prototype reconstructed a different frame');
    }
    previous = current;
  }
  const summarize = (samples) => Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, values.summary()]));
  return {
    snapshots: trace.length, peak, churn, sizes: summarize(sizes), timing: summarize(timing), quantizationError: summarize(errors),
    meanComposition: Object.fromEntries(Object.entries(totals).map(([key, total]) => [key, total / trace.length])),
    meanRepeatedKeys: repeatedKeys / trace.length, meanRepeatedStrings: repeatedStrings / trace.length,
  };
}

const directory = process.argv[2];
if (!directory) throw new Error('Usage: node scripts/benchmark/snapshot-audit.mjs <legacy --trace output directory>');
const result = {};
for (const name of (await readdir(directory)).filter((name) => name.endsWith('.trace.json'))) {
  result[name.replace('.trace.json', '')] = audit(JSON.parse(await readFile(join(directory, name), 'utf8')));
}
if (!Object.keys(result).length) throw new Error('No trace files found');
await writeFile(join(directory, 'audit.json'), JSON.stringify(result, null, 2) + '\n');
