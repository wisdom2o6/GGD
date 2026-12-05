import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';

const { values } = parseArgs({ options: { ...Object.fromEntries([
  'root', 'output', 'up', 'down', 'jitter', 'spike', 'seed', 'trials', 'sweep', 'chrome', 'mode',
  'attacker-up', 'attacker-down', 'cue-source',
].map((key) => [key, { type: 'string' }])), periodic: { type: 'boolean' }, 'live-parry': { type: 'boolean' },
  'cue-only': { type: 'boolean' }, simultaneous: { type: 'boolean' } } });
const root = resolve(values.root ?? '.');
const output = resolve(values.output ?? 'benchmarks/results/phase25d/browser');
const integer = (key, fallback, max) => {
  const value = Number(values[key] ?? fallback);
  if (!Number.isInteger(value) || value < 0 || value > max) throw Error(`Invalid --${key}`);
  return value;
};
const config = {
  up: integer('up', 0, 250), down: integer('down', 0, 250), jitter: integer('jitter', 0, 100),
  spike: integer('spike', 0, 500), seed: integer('seed', 2025, 2 ** 32 - 1),
  trials: integer('trials', 12, 128), combatMode: values.mode === 'PVE' ? 'PVE' : 'PVP',
  periodic: values.periodic ?? false,
};
const settings = values['cue-only'] ? [] : (values.sweep ?? '100').split(',').map(Number);
const cueSource = values['cue-source'] ?? 'canvas';
if (!['canvas', 'receipt'].includes(cueSource)) throw Error('Expected --cue-source canvas|receipt');
const attackerNetwork = { up: integer('attacker-up', config.up, 250), down: integer('attacker-down', config.down, 250) };
if (!config.trials || settings.some((value) => !Number.isInteger(value) || value < 50 || value > 150)) {
  throw Error('Expected positive trials and a 50–150 ms interpolation sweep');
}
const importFrom = (path) => import(pathToFileURL(join(root, path)).href);
const [{ startGameServer }, { GameWorld }, { Player }, { Dummy }] = await Promise.all([
  importFrom('src/server/GameServer.ts'), importFrom('src/server/GameWorld.ts'),
  importFrom('src/shared/Player.ts'), importFrom('src/shared/Dummy.ts'),
]);
const trace = new LatencyTrace(32_768);
const probeSource = await readFile(new URL('./browserProbe.mjs', import.meta.url), 'utf8');
let world;
const snapshot = GameWorld.prototype.snapshot;
GameWorld.prototype.snapshot = function (...args) {
  world = this;
  return snapshot.apply(this, args);
};
const dummyTiming = [];
if (values['live-parry']) {
  const updateDummy = GameWorld.prototype.updateDummy;
  GameWorld.prototype.updateDummy = function (...args) {
    const before = this.dummy.state;
    updateDummy.apply(this, args);
    if (before !== this.dummy.state && dummyTiming.length < 128) {
      dummyTiming.push({ state: this.dummy.state, tick: this.currentTick, at: performance.now() });
    }
  };
}
const game = await startGameServer({
  port: 0, combatMode: config.combatMode, log() {},
  trace,
});
const vite = await createServer({
  root, server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error',
  plugins: [{
    name: 'ggd-responsiveness-probe',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('/src/client/main.ts', '/ggd-probe.mjs'),
    },
    resolveId(id) {
      if (id === '/ggd-probe.mjs') return id;
    },
    load(id) {
      if (id === '/ggd-probe.mjs') return probeSource;
    },
  }],
});
await vite.listen();
const app = `http://127.0.0.1:${vite.httpServer.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'ggd25d-chrome-'));
const chrome = spawn(values.chrome ?? process.env.GGD_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=0', '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--no-first-run', `--user-data-dir=${profile}`, 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
let socket;
async function until(check, label, timeout = 6000) {
  const end = performance.now() + timeout;
  do {
    const found = await check();
    if (found) return found;
    await delay(16);
  } while (performance.now() < end);
  throw Error(`Timed out waiting for ${label}`);
}
const samples = (values) => {
  const result = new Samples();
  for (const value of values) if (Number.isFinite(value)) result.add(value);
  return result.summary();
};
try {
  const address = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => undefined), 'Chrome');
  const [port, path] = address.trim().split(/\r?\n/);
  socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let requestId = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    const request = pending.get(reply.id);
    if (request) {
      pending.delete(reply.id);
      clearTimeout(request.timer);
      if (reply.error) request.reject(Error(reply.error.message));
      else request.resolve(reply.result);
    }
  };
  function call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(`Chrome did not reply to ${method}`)); }, 6000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  async function page(width, height, legacy = false, network = {}) {
    const { browserContextId } = await call('Target.createBrowserContext');
    const { targetId } = await call('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, args) => call(method, args, sessionId);
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source:
      `window.ggdProbeConfig = ${JSON.stringify({ ...config, ...network, port: game.port, legacy })}` });
    const evaluate = async (expression) => {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description ?? expression);
      return response.result.value;
    };
    const key = (code, type) => send('Input.dispatchKeyEvent', {
      type, code, key: code === 'Space' ? ' ' : code === 'ShiftLeft' ? 'Shift' : code.at(-1),
    });
    const tap = async (code) => { await key(code, 'keyDown'); await key(code, 'keyUp'); };
    const pointer = async (type, x, y, button) => {
      const scale = Math.min(width / 1280, height / 720);
      await send('Input.dispatchMouseEvent', { type, x: x * scale + (width - 1280 * scale) / 2,
        y: y * scale + (height - 720 * scale) / 2, ...(button ? { button, clickCount: 1 } : {}) });
    };
    const go = (suffix = '/?mode=guest') => send('Page.navigate', { url: app + suffix });
    const snapshot = () => evaluate('ggdProbe.snapshots.findLast(s => s.type==="snapshot")');
    const welcome = () => until(() => evaluate('window.ggdProbe?.snapshots.findLast(s => s.type==="welcome")'), 'welcome');
    const clock = () => evaluate('performance.now()');
    const readAfter = (from) => evaluate(`Object.fromEntries(['inputs','sent','actions','frames','snapshots'].map(key =>
      [key,ggdProbe[key].filter(item => item.at >= ${from})]))`);
    return { go, evaluate, key, tap, pointer, snapshot, welcome, clock, readAfter };
  }
  const actor = await page(1000, 650);
  const observer = await page(720, 900, false, attackerNetwork);
  const legacy = await page(900, 700, true);
  await actor.go();
  const own = (await actor.welcome()).playerId;
  await observer.go();
  const remote = (await observer.welcome()).playerId;
  await legacy.go();
  const original = (await legacy.welcome()).playerId;
  assert.notEqual(own, remote);
  await until(async () => (await actor.snapshot())?.players.length === 3, 'full mixed roster');
  assert.deepEqual(await actor.evaluate('ggdProbe.protocols'), ['ggd-pvp-v1-compact-1']);
  assert.deepEqual(await legacy.evaluate('ggdProbe.protocols'), ['ggd-pvp-v1']);
  const movements = [], actions = [], interpolation = [];
  function place(id, x, y, z = 0, hp = 100) {
    const player = new Player(x, y);
    player.z = z;
    player.hp = hp;
    world.players.get(id).player = player;
  }
  async function fixture(opponent = 1000, z = 0) {
    place(own, 400, 450, z);
    place(remote, opponent, 450, z);
    place(original, 110, 100);
    world.dummy = new Dummy(1100, 140, false);
    // Allow pre-existing frames to pass through the interpolation window.
    await delay(280 + config.down + config.jitter + config.spike);
  }
  for (const setting of settings) {
    await observer.evaluate(`ggdProbeConfig.interpolation = ${setting}`);
    for (let trial = 0; trial < config.trials; trial++) {
      await fixture();
      await delay((13 * trial) % 34);
      const [from, remoteFrom] = await Promise.all([actor.clock(), observer.clock()]);
      await actor.key('KeyD', 'keyDown');
      await delay(110);
      await actor.key('KeyD', 'keyUp');
      await delay(400 + config.up + config.down + config.spike);
      const [a, b] = await Promise.all([actor.readAfter(from), observer.readAfter(remoteFrom)]);
      const input = a.inputs.find((event) => event.key === 'KeyD' && event.type === 'keydown');
      const release = a.inputs.find((event) => event.key === 'KeyD' && event.type === 'keyup');
      const sent = a.sent.find((input) => input.move.x === 1);
      const ack = a.snapshots.find((frame) => frame.players?.some((player) => player.id === own &&
        player.lastProcessedSeq >= sent?.seq && player.x > 401));
      const moving = (frame) => frame.players.some((player) => player.id === own && player.x > 401);
      const local = a.frames.find(moving), delayed = b.frames.find(moving);
      assert.ok(input && release && sent && ack && local && delayed);
      const authoritative = ack.players.find((p) => p.id === own);
      // Offline comparison only. Apply the measured key edge to the same Player integrator.
      const model = new Player(400, 450);
      const bounds = { width: 1280, height: 720 };
      let prototypeFirstStepMs;
      const dt = 1 / 60;
      for (let time = input.at + dt * 1000; time <= ack.at; time += dt * 1000) {
        model.updateMovement(dt, { x: time < release.at ? 1 : 0, y: 0 }, { x: 1280, y: 450 }, bounds);
        if (prototypeFirstStepMs === undefined && model.pos.x > 401) prototypeFirstStepMs = time - input.at;
      }
      movements.push({ setting, trial, seq: sent.seq, ackTick: ack.tick, ackSeq: authoritative.lastProcessedSeq,
        prototypeFirstStepMs, prototypeLeadAtAck: model.pos.x - authoritative.x,
        sendMs: sent.at - input.at, ackMs: ack.at - sent.at, localMs: local.at - input.at,
        remoteAfterSnapshotMs: delayed.at - b.snapshots.find((frame) => frame.players?.some((p) => p.id === own && p.x > 401)).at });
      const valid = b.frames.filter((frame) => frame.occupancy > 0);
      const xAt = (frame) => frame.players.find((player) => player.id === own)?.x;
      const jumps = valid.slice(1).map((frame, i) => Math.abs(xAt(frame) - xAt(valid[i])));
      interpolation.push({ setting, frames: valid.length, underruns: valid.filter((frame) => frame.underrun).length,
        ageMs: samples(valid.map((frame) => frame.age)), occupancy: samples(valid.map((frame) => frame.occupancy)),
        lagTicks: samples(valid.map((frame) => frame.latestTick - frame.tick)), maxStep: Math.max(...jumps) });
    }
  }
  const actionCases = values['cue-only'] ? [] : [['JUMP', 'Space'], ['DASH', 'ShiftLeft'], ['ATTACK', undefined], ['SKILL_2', 'Digit2']];
  for (const [type, code] of actionCases) {
    await fixture(type === 'ATTACK' ? 476 : type === 'SKILL_2' ? 620 : 1000);
    await actor.pointer('mouseMoved', 620, 450);
    const [from, remoteFrom] = await Promise.all([actor.clock(), observer.clock()]);
    if (code) await actor.tap(code);
    else {
      await actor.pointer('mousePressed', 476, 450, 'left');
      await actor.pointer('mouseReleased', 476, 450, 'left');
    }
    await delay(930 + config.up + config.down + config.spike);
    const [a, b] = await Promise.all([actor.readAfter(from), observer.readAfter(remoteFrom)]);
    const input = a.inputs.find((item) => item.type === (code ? 'keydown' : 'mousedown'));
    const created = a.actions.find((item) => item.type === type);
    const sent = a.sent.find((item) => item.action?.id === created?.id);
    const visible = (frame) => frame.players?.some((p) => p.id === own && (
      type === 'JUMP' ? p.z > 0 : type === 'DASH' ? p.dashing : type === 'ATTACK' ? p.attack : p.casting));
    const local = a.frames.find(visible), delayed = b.frames.find(visible);
    const serverFrame = a.snapshots.find(visible);
    assert.ok(input && created && sent && local && delayed && serverFrame, type);
    const event = a.frames.find((frame) => frame.events?.some((item) => item.attackerId === own));
    const eventIds = event?.events.filter((item) => item.attackerId === own).map((item) => item.id);
    const eventFrame = a.snapshots.find((frame) =>
      [frame.combatEvents, frame.projectileEvents].some((items) => items?.some((item) => eventIds?.includes(item.id))));
    actions.push({ type, id: created.id, seq: sent.seq, createMs: created.at - input.at, sendMs: sent.at - input.at,
      localMs: local.at - input.at, receiptToCanvasMs: local.at - serverFrame.at, firstTick: serverFrame.tick,
      remoteAfterSnapshotMs: delayed.at - b.snapshots.find(visible).at,
      feedbackMs: event ? event.at - input.at : null, eventIds, feedbackSnapshotTick: eventFrame?.tick });
  }
  async function clockOffset(page) {
    let narrowest;
    for (let attempt = 0; attempt < 8; attempt++) {
      const start = performance.now();
      const browser = await page.clock();
      const end = performance.now();
      const bounds = { min: start - browser - 0.1, max: end - browser + 0.1 };
      if (!narrowest || bounds.max - bounds.min < narrowest.max - narrowest.min) narrowest = bounds;
    }
    return narrowest;
  }
  const liveParry = [];
  if (values['live-parry']) {
    const offsets = values['cue-only'] && config.combatMode === 'PVP' ? Array(config.trials).fill(0) : [0, 100, 200];
    for (const offset of offsets) {
      await fixture(config.combatMode === 'PVP' ? 480 : 1000);
      const sync = await clockOffset(actor);
      const fixtureTick = world.currentTick;
      const from = await actor.clock();
      if (config.combatMode === 'PVE') {
        world.dummy = new Dummy(480, 450, false);
        world.dummy.attackCooldownTimer = 0.05;
      } else {
        await observer.pointer('mousePressed', 400, 450, 'left');
        await observer.pointer('mouseReleased', 400, 450, 'left');
      }
      const predicate = config.combatMode === 'PVE' ? 'f.dummy?.attack' :
        `f.players.find(p => p.id === ${JSON.stringify(remote)})?.attack`;
      const source = cueSource === 'receipt' ? 'snapshots' : 'frames';
      const cue = await until(() => actor.evaluate(`ggdProbe.${source}.find(f =>
        f.at >= ${from} && (${predicate})?.phase === 'ATTACK_STARTUP')`).then((match) => match || (
          actor.evaluate(`ggdProbe.frames.some(f => f.at >= ${from} && f.events.some(e => e.targetId === ${JSON.stringify(own)}))`)
            .then((didContact) => didContact ? { missed: true } : undefined)
        )), 'parry cue or resolved contact');
      const remaining = cue.missed ? 0 : Math.max(0, (cue.handledAt ?? cue.at) + offset - await actor.clock());
      if (remaining) await delay(remaining);
      if (!cue.missed) await actor.tap('KeyE');
      await delay(800 + config.up + config.down);
      const a = await actor.readAfter(from);
      const press = a.inputs.find((event) => event.key === 'KeyE' && event.type === 'keydown');
      const action = a.actions.find((item) => item.type === 'PARRY');
      const defense = a.frames.find((frame) => frame.events?.some((event) => event.targetId === own));
      const event = defense?.events.find((item) => item.targetId === own);
      assert.ok(event, 'Expected an authoritative contact');
      const rows = trace.read();
      const incoming = rows.find((item) => item.stage === 'event' && item.eventId === event.id);
      const activation = rows.find((item) => item.playerId === own && item.stage === 'executed' && item.origin?.id === action?.id);
      const receipt = rows.find((item) => item.playerId === own && item.stage === 'received' && item.origin?.id === action?.id);
      const attackMark = (stage, state) => config.combatMode === 'PVE' ?
        dummyTiming.find((item) => item.tick > fixtureTick && item.state === state) :
        rows.find((item) => item.playerId === remote && item.tick > fixtureTick && item.stage === stage &&
          item.origin?.type === 'ATTACK');
      const startup = attackMark('executed', 'ATTACK_STARTUP'), active = attackMark('active', 'ATTACK_ACTIVE');
      const attack = (frame) => config.combatMode === 'PVE' ? frame.dummy?.attack : frame.players?.find((p) => p.id === remote)?.attack;
      const startupPacket = a.snapshots.find((frame) => attack(frame)?.phase === 'ATTACK_STARTUP');
      const drawnStartup = a.frames.find((frame) => attack(frame)?.phase === 'ATTACK_STARTUP');
      const send = rows.find((item) => item.stage === 'send' && item.playerId === own && item.tick === startupPacket?.tick);
      const margin = (mark) => mark && incoming && [incoming.at - mark - sync.max, incoming.at - mark - sync.min];
      liveParry.push({ offset, cueSource, missedCue: cue.missed === true,
        observedOffsetMs: press && press.at - (cue.handledAt ?? cue.at), actionId: action?.id, sync,
        attackStartTick: startup?.tick, activeTick: active?.tick, startupSnapshotTick: startupPacket?.tick,
        startToSendMs: startup && send && send.at - startup.at,
        receiptToDecodeMs: startupPacket && startupPacket.handledAt - startupPacket.at,
        receiptToCanvasMs: startupPacket && drawnStartup && drawnStartup.at - startupPacket.at,
        receiptMarginMs: margin(startupPacket?.handledAt), canvasMarginMs: margin(drawnStartup?.at),
        serverArrivalMarginMs: incoming && receipt && incoming.at - receipt.at,
        activationTick: activation?.tick, contactTick: event.tick, hp: defense.players.find((player) => player.id === own).hp,
        success: event.type === 'PARRY_SUCCESS', contactRenderMs: press && defense.at - press.at });
    }
  }
  const simultaneous = [];
  if (values.simultaneous && config.combatMode === 'PVP') {
    for (let i = 0; i < config.trials; i++) {
      await fixture(480);
      const before = world.currentTick;
      await Promise.all([actor.pointer('mousePressed', 480, 450, 'left'), observer.pointer('mousePressed', 400, 450, 'left')]);
      await Promise.all([actor.pointer('mouseReleased', 480, 450, 'left'), observer.pointer('mouseReleased', 400, 450, 'left')]);
      await delay(260 + Math.max(config.up, attackerNetwork.up) + config.down);
      const rows = trace.read();
      const executed = (id) => rows.find((row) => row.tick > before && row.playerId === id && row.stage === 'executed' && row.origin.type === 'ATTACK');
      const contact = rows.find((row) => row.tick > before && row.stage === 'hit');
      assert.ok(contact);
      simultaneous.push({ attackA: executed(own)?.tick, attackB: executed(remote)?.tick, contactTick: contact.tick,
        winner: contact.playerId === own ? 'A' : 'B', eventId: contact.eventId,
        hp: [world.players.get(own).player.hp, world.players.get(remote).player.hp] });
    }
  }
  const latest = await actor.readAfter(await actor.clock() - 700);
  const snapshots = latest.snapshots.filter((item) => item.type === 'snapshot');
  const records = trace.read();
  const elapsed = (from, to) => from && to ? to.at - from.at : null;
  for (const action of actions) {
    const marks = records.filter((entry) => entry.playerId === own && entry.origin?.id === action.id &&
      entry.origin.seq === action.seq);
    const stage = (name) => marks.find((entry) => entry.stage === name);
    const received = stage('received');
    const executed = stage('executed');
    const outcome = marks.find((entry) => action.eventIds?.includes(entry.eventId));
    const firstSnapshot = records.find((entry) => entry.stage === 'snapshot' && entry.tick === action.firstTick);
    const feedbackSnapshot = records.find((entry) => entry.stage === 'snapshot' && entry.tick === action.feedbackSnapshotTick);
    const feedbackSend = records.find((entry) => entry.stage === 'send' && entry.tick === action.feedbackSnapshotTick &&
      entry.playerId === own);
    action.server = {
      receivedToValidatedMs: elapsed(received, stage('validated')),
      receivedToExecutedMs: elapsed(received, executed),
      bufferedToExecutedMs: elapsed(stage('buffered'), executed),
      executedToActiveMs: elapsed(executed, stage('active')),
      executedToSnapshotMs: elapsed(executed, firstSnapshot),
      executedToSpawnMs: elapsed(executed, stage('spawned')),
      spawnToContactMs: elapsed(marks.find((entry) => entry.stage === 'spawned' && entry.projectileId === outcome?.projectileId), outcome),
      executedToContactMs: elapsed(executed, outcome),
      contactToSnapshotMs: elapsed(outcome, feedbackSnapshot),
      snapshotToSendMs: elapsed(feedbackSnapshot, feedbackSend),
    };
  }
  const result = {
    config, attackerNetwork, root, chrome: await call('Browser.getVersion'), playerId: own,
    movements, actions, interpolation, liveParry, simultaneous, trace: records,
    decodeAndDispatchMs: samples(snapshots.map((item) => item.handledAt - item.at)),
    snapshotIntervalsMs: samples(snapshots.slice(1).map((item, index) => item.at - snapshots[index].at)),
    summary: settings.map((setting) => {
      const rows = movements.filter((item) => item.setting === setting);
      const frames = interpolation.filter((item) => item.setting === setting);
      return {
        setting, trials: rows.length, sendMs: samples(rows.map((row) => row.sendMs)),
        ackMs: samples(rows.map((row) => row.ackMs)), localMs: samples(rows.map((row) => row.localMs)),
        remoteAfterSnapshotMs: samples(rows.map((row) => row.remoteAfterSnapshotMs)),
        prototypeFirstStepMs: samples(rows.map((row) => row.prototypeFirstStepMs)),
        prototypeLeadAtAck: samples(rows.map((row) => row.prototypeLeadAtAck)),
        underrunRate: frames.reduce((sum, row) => sum + row.underruns, 0) / frames.reduce((sum, row) => sum + row.frames, 0),
        maxStep: Math.max(...frames.map((row) => row.maxStep)),
      };
    }),
  };
  await actor.evaluate('ggdProbe.sockets.at(-1).close()');
  await until(async () => (await actor.welcome()).playerId !== own, 'reconnect');
  await actor.go('/?mode=offline');
  await until(() => actor.evaluate('location.search === "?mode=offline" && document.querySelector("canvas")?.width === innerWidth'), 'offline');
  await actor.tap('Space');
  assert.equal(await actor.evaluate('ggdProbe.sockets.length'), 0);
  result.trace = trace.read();
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'browser.json'), JSON.stringify(result, null, 2) + '\n');
  const headers = ['Delay ms', 'Trials', 'Input-send p50 ms', 'Input-Canvas p50 ms', 'Input-Canvas p95 ms',
    'Remote receive-Canvas p50 ms', 'Underrun %', 'Max step'];
  const rows = result.summary.map((item) => [item.setting, item.trials, item.sendMs.p50, item.localMs.p50, item.localMs.p95,
    item.remoteAfterSnapshotMs.p50, item.underrunRate * 100, item.maxStep].map((n) => n.toFixed(3)));
  const tables = [];
  if (rows.length) tables.push({ name: 'browser', columns: headers, rows });
  if (liveParry.length) tables.push({ name: 'telegraph', columns: [
    'Cue', 'Offset ms', 'First startup tick', 'Snapshot tick', 'Active tick', 'Contact tick', 'Activation tick',
    'Receipt-to-Canvas ms', 'Canvas margin lower ms', 'Canvas margin upper ms', 'Input arrival margin ms', 'Parried', 'HP',
  ], rows: liveParry.map((item) => [item.cueSource, item.observedOffsetMs, item.attackStartTick, item.startupSnapshotTick,
    item.activeTick, item.contactTick, item.activationTick, item.receiptToCanvasMs, item.canvasMarginMs?.[0],
    item.canvasMarginMs?.[1], item.serverArrivalMarginMs, item.success, item.hp]) });
  if (simultaneous.length) tables.push({ name: 'simultaneous', columns: [
    'Attack A tick', 'Attack B tick', 'Contact tick', 'Winner', 'HP A', 'HP B',
  ], rows: simultaneous.map((item) => [item.attackA, item.attackB, item.contactTick, item.winner, ...item.hp]) });
  const cell = (value) => typeof value === 'number' ? Number(value.toFixed(3)) : value ?? '';
  await Promise.all(tables.map((table) => writeFile(join(output, table.name + '.csv'), [table.columns, ...table.rows]
    .map((row) => row.map(cell).join(',')).join('\n') + '\n')));
  await writeFile(join(output, 'browser.md'), ['# Chrome responsiveness', '',
    ...tables.flatMap(({ name, columns, rows }) => [`## ${name}`, '',
      ...[columns, columns.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`), '']),
  ].join('\n'));
  console.log(output);
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.close();
  if (chrome.pid) chrome.kill();
  await Promise.all([vite.close(), game.close()]);
}
