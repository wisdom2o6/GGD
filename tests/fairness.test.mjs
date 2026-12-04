import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comboTrial, defenseTrial, respawnTrial, simultaneous } from '../scripts/benchmark/balance.mjs';
import { parryTrial } from '../scripts/benchmark/parry-latency.mjs';

test('same-tick lethal ties depend on absolute tick and IDs, with join order and mirroring controlled', () => {
  const base = simultaneous({ tick: 100_002 });
  assert.equal(base.first, 'A');
  assert.deepEqual(base.hp, [15, 0]);
  assert.deepEqual(simultaneous({ tick: 100_002, reversedJoin: true, mirror: true }), base);
  assert.equal(simultaneous({ tick: 100_003 }).first, 'B');
  assert.equal(simultaneous({ tick: 100_002, reversedIds: true }).first, 'B');
  assert.equal(simultaneous({ tick: 100_002, arrival: [1, 0] }).first, 'B');
  // The candidate only replaces ordering for the isolated two-player fixture.
  assert.equal(simultaneous({ tick: 100_002, encounterFirst: 1 }).first, 'B');
  assert.deepEqual(simultaneous({ tick: 100_002 }), base);
});

test('three concurrent non-lethal attacks rotate the first contact and preserve replay determinism', () => {
  const parameters = { count: 3, lethal: false };
  const series = [0, 1, 2].map((tick) => simultaneous({ ...parameters, tick }));
  assert.deepEqual(series.map(({ first }) => first), ['A', 'B', 'C']);
  for (const [tick, outcome] of series.entries()) {
    assert.equal(outcome.hits.length, 2);
    assert.equal(new Set(outcome.hits.map((hit) => hit.tick)).size, 1);
    assert.deepEqual(simultaneous({ ...parameters, tick, reversedJoin: true }), outcome);
  }
});

test('confirmed startup receipt and delayed telegraph define distinct parry margins', () => {
  const config = { mode: 'PVP', stage: 1, air: false, offset: 0, dispatch: 'urgent', seed: 2025 };
  const baseline = parryTrial(config);
  const candidate = parryTrial({ ...config, presentation: 0 });
  assert.equal(baseline.contactTick, candidate.contactTick);
  assert.equal(baseline.startTick, candidate.startTick);
  assert.equal(baseline.visibleMarginMs, candidate.visibleMarginMs - 100);
  assert.equal(baseline.success, false);
  assert.equal(candidate.success, true);
  assert.deepEqual(candidate.reward, { defenderCooldown: 0, attackerStagger: 0.85 });
  const away = parryTrial({ ...config, presentation: 0, up: 100, down: 25 });
  assert.equal(away.success, false);
  assert.ok(away.arrivalMarginMs < 0);
});

test('ordinary chaining, aerial separation and projectile dash expiration are observable outcomes', () => {
  const scenario = { distance: 60, defense: 'none', delayTicks: 0 };
  const ground = comboTrial({ ...scenario, air: false });
  const air = comboTrial({ ...scenario, air: true });
  assert.deepEqual(ground.hits.map(({ damage }) => damage), [15, 20, 35]);
  assert.deepEqual(air.stages.map(({ air, stage }) => [air, stage]), [[true, 1], [true, 2], [true, 3]]);
  assert.deepEqual(air.hits.map(({ damage }) => damage), [18]);
  assert.deepEqual(defenseTrial('projectiles', 'onContact').finalHp, [100, 100, 58]);
  assert.deepEqual(defenseTrial('projectiles', 'onExpiry').finalHp, [100, 58, 100]);
});

test('the respawn tick excludes contact while a fresh dash can evade the next tick', () => {
  const stationary = respawnTrial(false);
  const dashing = respawnTrial(true);
  assert.equal(stationary.respawnMs, 600);
  assert.equal(stationary.hpOnRespawn, 100);
  assert.equal(stationary.firstDamage, stationary.aliveAt + 1);
  assert.equal(stationary.finalHp, 86);
  assert.equal(stationary.dashDuringDefeatRejected, true);
  assert.equal(dashing.postRespawnDash, true);
  assert.equal(dashing.finalHp, 100);
});
