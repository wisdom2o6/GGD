import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { GameWorld } from '../../src/server/GameWorld.ts';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';
import { SIMULATION_HZ, SNAPSHOT_HZ, INPUT_HZ, WORLD_SIZE } from '../../src/shared/config.ts';
import { seededRandom } from './scenarios.mjs';

const stepMs = 1000 / SIMULATION_HZ;
const neutral = { x: 0, y: 0 };
const sampleTicks = SIMULATION_HZ / SNAPSHOT_HZ;

function simulate({ mode, attackAt, parryAt, priority }, traceEnabled = false) {
  let now = 0;
  const trace = traceEnabled ? new LatencyTrace(256, () => now) : undefined;
  const world = new GameWorld(mode, undefined, trace);
  const defender = priority ? 'z-defender' : 'a-defender';
  const attacker = priority ? 'a-attacker' : 'z-attacker';
  const defenderX = priority ? 560 : 400;
  const attackerX = 480;
  const y = 360;
  if (priority && mode === 'PVP') world.spawn(attacker);
  world.spawn(defender);
  if (!priority && mode === 'PVP') world.spawn(attacker);
  world.players.get(defender).player.pos = { x: defenderX, y };
  if (mode === 'PVP') world.players.get(attacker).player.pos = { x: attackerX, y };
  world.dummy.pos = { x: mode === 'PVE' ? attackerX : 1100, y };
  world.dummy.attackCooldownTimer = mode === 'PVE' ? attackAt / 1000 : 10;
  const input = (id, seq, x, action) => world.setInput(id, {
    type: 'input', version: 1, seq, move: neutral, aim: { x: x / WORLD_SIZE.width, y: y / WORLD_SIZE.height },
    action: action && { type: action, id: 0 },
  }, now);
  input(defender, 0, attackerX);
  let telegraphTick, contact, parrySent = false, attackSent = false;
  for (let tick = 1; tick <= 105; tick++) {
    now = tick * stepMs;
    if (!attackSent && mode === 'PVP' && now >= attackAt) {
      attackSent = true;
      input(attacker, 0, defenderX, 'ATTACK');
    }
    if (!parrySent && now >= parryAt) {
      parrySent = true;
      input(defender, 1, attackerX, 'PARRY');
    }
    world.step(1 / SIMULATION_HZ, now);
    if (tick % sampleTicks === 0 && telegraphTick === undefined) {
      const state = mode === 'PVE' ? world.dummy.state : world.players.get(attacker).player.state;
      if (state === 'ATTACK_STARTUP') telegraphTick = tick;
    }
    const effects = world.drainCombatEvents();
    contact ??= effects.find((event) => event.targetId === defender);
  }
  const phase = trace?.read().find((item) => item.stage === 'executed' && item.origin?.type === 'PARRY');
  return { telegraphTick, contact, activationTick: phase?.tick, activationAt: phase?.at,
    hp: world.players.get(defender).player.hp };
}

export function parryTrial({ mode, offset, up = 0, down = 0, jitter = 0, interpolation = 100, priority = false,
  phase = 0, seed = 2025, dispatch = 'periodic' }) {
  const random = seededRandom(seed);
  const lag = (base) => Math.max(0, base + (2 * random() - 1) * jitter);
  const attackAt = 300 + phase;
  const original = simulate({ mode, attackAt, priority });
  if (original.telegraphTick === undefined || !original.contact) throw Error('Fixture did not produce a sampled telegraph and contact');
  const telegraphAt = original.telegraphTick * stepMs + lag(down) + interpolation;
  const inputAt = telegraphAt + offset;
  const sampleMs = 1000 / INPUT_HZ;
  const sendAt = dispatch === 'urgent' ? inputAt : Math.ceil(inputAt / sampleMs) * sampleMs;
  const receiveAt = sendAt + lag(up);
  const result = simulate({ mode, attackAt, parryAt: receiveAt, priority }, true);
  const success = result.contact?.type === 'PARRY_SUCCESS';
  const broadcastAt = sampleTicks * Math.ceil(result.contact.tick / sampleTicks) * stepMs;
  return { mode, dispatch, offset, up, down, jitter, interpolation, seed, priority,
    telegraphAt, inputAt, sendAt, receiveAt, activationTick: result.activationTick,
    inputToActivationMs: result.activationAt === undefined ? null : result.activationAt - inputAt,
    telegraphTick: original.telegraphTick, contactTick: result.contact.tick, success, hp: result.hp,
    feedbackEstimateMs: success ? broadcastAt + lag(down) + interpolation - inputAt : null,
  };
}

async function main() {
  const { values } = parseArgs({ options: { output: { type: 'string' }, seed: { type: 'string' } } });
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

if (import.meta.main) await main();
