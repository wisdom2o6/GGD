import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { GameWorld } from '../../src/server/GameWorld.ts';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';
import { AIR_COMBO, BASIC_COMBO } from '../../src/shared/combat.ts';
import { SIMULATION_HZ, SNAPSHOT_HZ, INPUT_HZ, WORLD_SIZE } from '../../src/shared/config.ts';
import { seededRandom } from './scenarios.mjs';

const stepMs = 1000 / SIMULATION_HZ;
const neutral = { x: 0, y: 0 };
const sampleTicks = SIMULATION_HZ / SNAPSHOT_HZ;

function simulate({ mode, attackAt, parryAt, priority, stage = 1, air = false, distance = 80,
  reverseJoin = priority, mirror = priority }, traceEnabled = false) {
  let now = 0;
  const trace = traceEnabled ? new LatencyTrace(256, () => now) : undefined;
  const world = new GameWorld(mode, undefined, trace);
  const defender = priority ? 'z-defender' : 'a-defender';
  const attacker = priority ? 'a-attacker' : 'z-attacker';
  const attackerX = 480;
  const defenderX = attackerX + (mirror ? distance : -distance);
  const y = 360;
  if (reverseJoin && mode === 'PVP') world.spawn(attacker);
  world.spawn(defender);
  if (!reverseJoin && mode === 'PVP') world.spawn(attacker);
  world.players.get(defender).player.pos = { x: defenderX, y };
  if (mode === 'PVP') world.players.get(attacker).player.pos = { x: attackerX, y };
  world.dummy.pos = { x: mode === 'PVE' ? attackerX : 1100, y };
  world.dummy.attackCooldownTimer = mode === 'PVE' ? attackAt / 1000 : 10;
  const input = (id, seq, x, action) => world.setInput(id, {
    type: 'input', version: 1, seq, move: neutral, aim: { x: x / WORLD_SIZE.width, y: y / WORLD_SIZE.height },
    action: action && { type: action, id: 0 },
  }, now);
  input(defender, 0, attackerX);
  let attackStartTick, activeTick, telegraphTick, contact, reward, parrySent = false, attackSent = false;
  for (let tick = 1; tick <= 105; tick++) {
    now = tick * stepMs;
    if (!attackSent && mode === 'PVP' && now >= attackAt) {
      attackSent = true;
      const player = world.players.get(attacker).player;
      player.comboIndex = stage - 1;
      if (air) player.z = 48;
      input(attacker, 0, defenderX, 'ATTACK');
    }
    if (!parrySent && now >= parryAt) {
      parrySent = true;
      input(defender, 1, attackerX, 'PARRY');
    }
    world.step(1 / SIMULATION_HZ, now);
    const attackerState = mode === 'PVE' ? world.dummy : world.players.get(attacker).player;
    if (attackerState.state === 'ATTACK_STARTUP') {
      attackStartTick ??= tick;
      if (tick % sampleTicks === 0) telegraphTick ??= tick;
    }
    if (attackerState.state === 'ATTACK_ACTIVE') activeTick ??= tick;
    const effects = world.drainCombatEvents();
    contact ??= effects.find((event) => event.targetId === defender);
    if (contact?.type === 'PARRY_SUCCESS' && !reward) reward = {
      defenderCooldown: world.players.get(defender).player.parryCooldownTimer,
      attackerStagger: attackerState.state === 'STAGGER' ? attackerState.stateTimer : null,
    };
  }
  const phase = trace?.read().find((item) => item.stage === 'executed' && item.origin?.type === 'PARRY');
  return { attackStartTick, activeTick, telegraphTick, contact, reward, activationTick: phase?.tick, activationAt: phase?.at,
    hp: world.players.get(defender).player.hp };
}

export function parryTrial({ mode, offset, up = 0, down = 0, jitter = 0, interpolation = 100, priority = false,
  phase = 0, seed = 2025, dispatch = 'periodic', stage = 1, air = false, distance = 80, reverseJoin, mirror,
  presentation = interpolation }) {
  if (!Number.isInteger(stage) || stage < 1 || stage > (air ? AIR_COMBO : BASIC_COMBO).length) {
    throw new RangeError('Invalid attack stage');
  }
  const random = seededRandom(seed);
  const lag = (base) => Math.max(0, base + (2 * random() - 1) * jitter);
  const attackAt = 300 + phase;
  const fixture = { mode, attackAt, priority, stage, air, distance, reverseJoin, mirror };
  const original = simulate(fixture);
  if (original.telegraphTick === undefined || !original.contact) throw Error('Fixture did not produce a sampled telegraph and contact');
  const firstReceiptAt = original.telegraphTick * stepMs + lag(down);
  const telegraphAt = firstReceiptAt + presentation;
  const inputAt = telegraphAt + offset;
  const sampleMs = 1000 / INPUT_HZ;
  const sendAt = dispatch === 'urgent' ? inputAt : Math.ceil(inputAt / sampleMs) * sampleMs;
  const receiveAt = sendAt + lag(up);
  const result = simulate({ ...fixture, parryAt: receiveAt }, true);
  const success = result.contact?.type === 'PARRY_SUCCESS';
  const broadcastAt = sampleTicks * Math.ceil(result.contact.tick / sampleTicks) * stepMs;
  const contactAt = result.contact.tick * stepMs;
  return { mode, dispatch, offset, up, down, jitter, interpolation, seed, priority, stage, air, distance, reverseJoin, mirror,
    presentation, firstReceiptAt, telegraphAt, inputAt, sendAt, receiveAt, activationTick: result.activationTick,
    startTick: original.attackStartTick, activeTick: original.activeTick,
    inputFromStartMs: inputAt - original.attackStartTick * stepMs, inputFromContactMs: inputAt - contactAt,
    observationDelayMs: telegraphAt - original.attackStartTick * stepMs,
    visibleMarginMs: contactAt - telegraphAt, arrivalMarginMs: contactAt - receiveAt,
    activationMarginTicks: result.activationTick === undefined ? null : result.contact.tick - result.activationTick,
    inputToActivationMs: result.activationAt === undefined ? null : result.activationAt - inputAt,
    telegraphTick: original.telegraphTick, contactTick: result.contact.tick, success, hp: result.hp, reward: result.reward,
    feedbackEstimateMs: success ? broadcastAt + lag(down) + interpolation - inputAt : null,
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    output: { type: 'string' }, seed: { type: 'string' }, 'phase25e': { type: 'boolean' }, trials: { type: 'string' },
  } });
  if (values.phase25e) return runFairnessSweep(values);
  const directory = values.output ?? 'benchmarks/results/phase25d/parry';
  const seed = Number(values.seed ?? 2025);
  if (!Number.isInteger(seed) || seed < 0 || seed > 2 ** 32 - 1) throw Error('Invalid seed');
  const networks = [
    ['local', 0, 0, 0], ['low', 25, 25, 5], ['moderate', 50, 50, 15],
    ['high', 100, 100, 15], ['asymmetric', 100, 25, 5], ['jitter', 50, 50, 30],
  ];
  const offsets = [-250, -200, -150, -100, -50, 0, 50, 100, 150, 200, 250, 300, 350];
  const rows = [];
  for (const mode of ['PVE', 'PVP']) {
    for (const [condition, up, down, jitter] of networks) {
      for (const interpolation of [75, 100, 125]) {
        for (const offset of offsets) {
          for (const dispatch of ['periodic', 'urgent']) {
            const trials = Array.from({ length: 16 }, (_, index) => parryTrial({
              mode, up, down, jitter, interpolation, offset, dispatch, phase: index * 2,
              seed: (seed + Math.imul(index, 2654435761)) >>> 0, priority: index % 2 === 0,
            }));
            const hits = trials.filter((trial) => trial.success).length;
            rows.push({ mode, condition, interpolation, offset, dispatch, hits, trials });
          }
        }
      }
    }
  }
  const header = ['Mode', 'Condition', 'Interpolation ms', 'Offset ms', 'Dispatch', 'Success', 'Total'];
  const data = rows.map((row) => [row.mode, row.condition, row.interpolation, row.offset, row.dispatch, row.hits, row.trials.length]);
  const mainRows = data.filter((row) => row[2] === 100);
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'parry.json'), JSON.stringify(rows) + '\n'),
    writeFile(join(directory, 'parry.csv'), [header, ...data].map((row) => row.join(',')).join('\n') + '\n'),
    writeFile(join(directory, 'parry.md'), [
      '# Scripted parry, 100 ms presentation setting', '',
      ...[header, header.map(() => '---'), ...mainRows].map((row) => `| ${row.join(' | ')} |`), '',
    ].join('\n')),
  ]);
  console.log(`${rows.length * 16} deterministic trials written to ${directory}`);
}

async function runFairnessSweep(values) {
  const seed = Number(values.seed ?? 2025);
  const trials = Number(values.trials ?? 8);
  if (!Number.isInteger(seed) || seed < 0 || seed > 2 ** 32 - 1) throw Error('Invalid seed');
  if (!Number.isInteger(trials) || trials < 1 || trials > 64) throw Error('Expected 1–64 trials');
  const directory = values.output ?? 'benchmarks/results/phase25e/parry';
  const conditions = [[0, 0, 0], [25, 25, 5], [50, 50, 15], [100, 100, 15],
    [100, 25, 5], [25, 100, 5], [75, 25, 15], [25, 75, 30]];
  const cases = [['PVE', false, 1], ...[false, true].flatMap((air) => [1, 2, 3].map((stage) => ['PVP', air, stage]))];
  const offsets = Array.from({ length: 29 }, (_, index) => (index - 14) * 25);
  const rows = [];
  for (const [mode, air, stage] of cases) for (const [up, down, jitter] of conditions) {
    for (const presentation of [100, 0]) for (const dispatch of ['periodic', 'urgent']) {
      for (const offset of offsets) {
        const samples = Array.from({ length: trials }, (_, i) => parryTrial({
          mode, air, stage, up, down, jitter, presentation, dispatch, offset,
          interpolation: 100, priority: Boolean(i & 1), reverseJoin: Boolean(i & 2), mirror: Boolean(i & 4),
          distance: 74 + 3 * (i % 5), phase: i * 2, seed: (seed + Math.imul(i, 2654435761)) >>> 0,
        }));
        rows.push({ name: mode === 'PVE' ? 'Dummy' : `${air ? 'Air' : 'Ground'} ${stage}`,
          up, down, jitter, presentation, dispatch, offset, successes: samples.filter(({ success }) => success).length, samples });
      }
    }
  }
  const header = ['Attack', 'Up', 'Down', 'Jitter', 'Cue delay', 'Dispatch', 'Offset', 'Parries', 'Trials'];
  const data = rows.map((row) => [row.name, row.up, row.down, row.jitter, row.presentation, row.dispatch,
    row.offset, row.successes, row.samples.length]);
  const selected = data.filter((row) => row[6] === 0);
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'parry.json'), JSON.stringify({ seed, trials, rows }) + '\n'),
    writeFile(join(directory, 'parry.csv'), [header, ...data].map((row) => row.join(',')).join('\n') + '\n'),
    writeFile(join(directory, 'parry.md'), ['# Cue-to-key offset 0, software model', '',
      ...[header, header.map(() => '---'), ...selected].map((row) => `| ${row.join(' | ')} |`), ''].join('\n')),
  ]);
  console.log(`${rows.length * trials} Phase 2.5E parry trials → ${directory}`);
}

if (import.meta.main) await main();
