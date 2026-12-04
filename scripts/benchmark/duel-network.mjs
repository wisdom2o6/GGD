import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { GameWorld } from '../../src/server/GameWorld.ts';
import { startGameServer } from '../../src/server/GameServer.ts';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';
import { Samples } from '../../src/server/metrics/ServerMetrics.ts';
import { Player } from '../../src/shared/Player.ts';
import { INPUT_HZ, MAX_PLAYERS, WORLD_SIZE } from '../../src/shared/config.ts';
import { createMeasurements, LoadClient } from './LoadClient.mjs';
import { seededRandom } from './scenarios.mjs';

const { values } = parseArgs({ options: {
  output: { type: 'string' }, trials: { type: 'string' }, seed: { type: 'string' }, clients: { type: 'string' },
} });
const trials = Number(values.trials ?? 4);
const seed = Number(values.seed ?? 2025);
const clientCount = Number(values.clients ?? 2);
if (!Number.isInteger(trials) || trials < 1 || trials > 30) throw new RangeError('Expected 1–30 trials per join order');
if (!Number.isInteger(seed) || seed < 0 || seed > 2 ** 32 - 1) throw new RangeError('Invalid seed');
if (!Number.isInteger(clientCount) || clientCount < 2 || clientCount > MAX_PLAYERS) throw new RangeError('Invalid client count');
const output = values.output ?? 'benchmarks/results/phase25e/duel';
const allConditions = [
  ['loopback', [0, 0, 0], [0, 0, 0]], ['matched-50', [50, 50, 15], [50, 50, 15]],
  ['A-up-heavy', [100, 25, 5], [25, 100, 5]], ['B-up-heavy', [25, 100, 5], [100, 25, 5]],
  ['A-up-moderate', [75, 25, 15], [25, 75, 15]], ['B-up-moderate', [25, 75, 15], [75, 25, 15]],
  ['A-low', [0, 0, 0], [50, 50, 15]], ['B-low', [50, 50, 15], [0, 0, 0]],
];
const conditions = clientCount === 2 ? allConditions : allConditions.filter(([name]) =>
  ['loopback', 'A-up-heavy', 'B-up-heavy'].includes(name));

let world;
const snapshot = GameWorld.prototype.snapshot;
GameWorld.prototype.snapshot = function (...args) {
  world = this;
  return snapshot.apply(this, args);
};
const trace = new LatencyTrace();
const server = await startGameServer({ port: 0, combatMode: 'PVP', log() {}, trace });
const neutral = { x: 0, y: 0 };
const rounds = [];
const background = [];
const backgroundStats = createMeasurements();
let backgroundPulse;

async function waitFor(check, description) {
  const deadline = performance.now() + 3000;
  while (performance.now() < deadline) {
    const value = check();
    if (value) return value;
    await delay(10);
  }
  throw Error(`Timed out waiting for ${description}`);
}

try {
  for (let i = 2; i < clientCount; i++) {
    background.push(new LoadClient(server.port, 'PVP', backgroundStats, { format: 'compact' }));
  }
  await Promise.all(background.map((client) => client.joined));
  if (background.length) {
    await waitFor(() => world, 'world for background clients');
    for (const [index, client] of background.entries()) {
      world.players.get(client.id).player = new Player(30 + (index % 14) * 85, 32 + Math.floor(index / 14) * 28);
    }
    backgroundStats.active = true;
    backgroundPulse = setInterval(() => {
      for (const client of background) client.input(neutral, { x: 0.5, y: 0.5 });
    }, Math.ceil(1000 / INPUT_HZ));
  }
  for (const [name, a, b] of conditions) {
    for (const first of ['A', 'B']) {
      const clients = {};
      const stats = {};
      try {
        for (const role of [first, first === 'A' ? 'B' : 'A']) {
          const [uplink, downlink, jitter] = role === 'A' ? a : b;
          stats[role] = createMeasurements();
          clients[role] = new LoadClient(server.port, 'PVP', stats[role], {
            uplink, downlink, jitter, format: role === 'A' ? 'compact' : 'legacy',
            random: seededRandom((seed ^ (role === 'A' ? 0x511c1 : 0xca37)) >>> 0),
          });
          await clients[role].joined;
          stats[role].active = true;
        }
        await waitFor(() => clients.A.snapshot && clients.B.snapshot && world, 'two client snapshots');
        world.dummy.pos = { x: 1100, y: 650 };
        world.dummy.attackCooldownTimer = 100;
        for (let trial = 0; trial < trials; trial++) {
          const positions = trial % 2 ? { A: 590, B: 510 } : { A: 510, B: 590 };
          for (const role of ['A', 'B']) {
            const entry = world.players.get(clients[role].id);
            entry.player = new Player(positions[role], 360);
            entry.player.hp = 15;
            entry.actions.length = 0;
            entry.bufferedAction = undefined;
            clients[role].ping();
          }
          // No synthetic delay is added to the game tick. Only the client's FIFO is delayed.
          const beforeTick = world.currentTick;
          const sentAt = performance.now();
          const actionIds = { A: clients.A.actionId, B: clients.B.actionId };
          for (const role of ['A', 'B']) {
            const other = role === 'A' ? 'B' : 'A';
            clients[role].input(neutral, { x: positions[other] / WORLD_SIZE.width, y: 0.5 }, 'ATTACK');
          }
          const read = () => trace.read().filter((row) => row.tick >= beforeTick && row.at >= sentAt);
          const winner = await waitFor(() => read().find((row) => row.stage === 'hit' && row.tick > beforeTick), 'authoritative lethal contact');
          const won = winner.playerId === clients.A.id ? 'A' : 'B';
          await waitFor(() => ['A', 'B'].every((role) => read().some((row) =>
            row.stage === 'received' && row.playerId === clients[role].id && row.origin?.id === actionIds[role])), 'both input receipts');
          await waitFor(() => ['A', 'B'].every((role) => clients[role].snapshot?.tick >= winner.tick), 'both clients through contact tick');
          const rows = read();
          const sides = Object.fromEntries(['A', 'B'].map((role) => {
            const matching = rows.filter((row) => row.playerId === clients[role].id && row.origin?.id === actionIds[role]);
            const received = matching.find((row) => row.stage === 'received');
            const executing = matching.find((row) => row.stage === 'executed');
            return [role, { id: clients[role].id, x: positions[role], actionId: actionIds[role],
              receivedMs: received.at - sentAt, receiveTick: received.tick, executeTick: executing?.tick,
              wasRejected: matching.some((row) => row.stage === 'rejected'), health: clients[role].snapshot.players.map((p) => [p.id, p.hp]) }];
          }));
          rounds.push({ name, conditions: { A: a, B: b }, first, trial, winner: won, contactTick: winner.tick,
            firstUuid: clients.A.id < clients.B.id ? 'A' : 'B', sides });
          await delay(92 + trial % 3 * 13);
        }
        for (const role of ['A', 'B']) {
          assert.equal(stats[role].failures, 0);
          assert.equal(stats[role].unexpectedCloses, 0);
        }
        for (const row of rounds.filter((item) => item.name === name && item.first === first)) {
          row.rtt = { A: stats.A.rtt.summary(), B: stats.B.rtt.summary() };
        }
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.close()));
        await waitFor(() => server.readResources().sessionCount === background.length, 'duel session cleanup');
      }
    }
  }
} finally {
  clearInterval(backgroundPulse);
  const unexpected = backgroundStats.unexpectedCloses;
  await Promise.all(background.map((client) => client.close()));
  await server.close();
  GameWorld.prototype.snapshot = snapshot;
  assert.equal(unexpected, 0);
  assert.equal(backgroundStats.failures, 0);
  assert.equal(server.readResources().sessionCount, 0);
}

const summary = conditions.map(([name, a, b]) => {
  const items = rounds.filter((row) => row.name === name);
  const difference = new Samples();
  for (const row of items) difference.add(row.sides.A.receivedMs - row.sides.B.receivedMs);
  return { name, a, b, winsA: items.filter((row) => row.winner === 'A').length,
    winsB: items.filter((row) => row.winner === 'B').length,
    sameReceiptTick: items.filter((row) => row.sides.A.receiveTick === row.sides.B.receiveTick).length,
    differenceMs: difference.summary() };
});
const column = ['Condition', 'A wins', 'B wins', 'Same receive tick', 'A minus B receipt p50 ms'];
const data = summary.map((row) => [row.name, row.winsA, row.winsB, row.sameReceiptTick, row.differenceMs.p50.toFixed(2)]);
await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(join(output, 'duel.json'), JSON.stringify({ seed, trials, clientCount,
    backgroundSnapshotCount: backgroundStats.snapshotCount, summary, rounds }, null, 2) + '\n'),
  writeFile(join(output, 'duel.csv'), [column, ...data].map((row) => row.join(',')).join('\n') + '\n'),
  writeFile(join(output, 'duel.md'), ['# Controlled real WebSocket duels', '',
    ...[column, column.map(() => '---'), ...data].map((row) => `| ${row.join(' | ')} |`), ''].join('\n')),
]);
console.log(`${rounds.length} live WebSocket duels → ${output}`);
