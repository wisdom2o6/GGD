import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { GameWorld, PLAYER_RESET_SECONDS } from '../../src/server/GameWorld.ts';
import { LatencyTrace } from '../../src/server/metrics/LatencyTrace.ts';
import { Player } from '../../src/shared/Player.ts';
import { Projectile } from '../../src/shared/Projectile.ts';
import { AIR_COMBO, BASIC_COMBO, DUMMY_ATTACK, PARRY_CONFIG, PROJECTILE_CONFIG, SKILL_CONFIG } from '../../src/shared/combat.ts';
import { ACTION_BUFFER_SECONDS, PVP_PARRY_STAGGER_SECONDS, SIMULATION_HZ, WORLD_SIZE } from '../../src/shared/config.ts';
import { seededRandom } from './scenarios.mjs';

const dt = 1 / SIMULATION_HZ;
const stepMs = dt * 1000;
const still = { x: 0, y: 0 };
const volley = SKILL_CONFIG.swordVolley;

// All private-state access in this module is confined to controlled test fixtures.
export function arena(ids, initialTick = 0) {
  let now = 0;
  const trace = new LatencyTrace(8192, () => now);
  const world = new GameWorld('PVP', undefined, trace);
  world.tick = initialTick;
  world.dummyId = 'fixture-dummy';
  const dummy = world.dummy;
  dummy.pos = { x: 1180, y: 620 };
  dummy.attackCooldownTimer = 100;
  const seq = new Map(ids.map((id) => [id, 0]));
  for (const id of ids) assert.ok(world.spawn(id));
  const player = (id) => world.players.get(id).player;
  const place = (id, x, y = 360, z = 0) => {
    Object.assign(player(id), { pos: { x, y }, z, vz: 0, vel: { ...still } });
  };
  function input(id, action, aim = player(id).pos, move = still) {
    const n = seq.get(id);
    seq.set(id, n + 1);
    world.setInput(id, { version: 1, type: 'input', seq: n, move,
      aim: { x: aim.x / WORLD_SIZE.width, y: aim.y / WORLD_SIZE.height }, action: action && { id: n, type: action } }, now);
    return n;
  }
  const events = [];
  function step(count = 1) {
    for (let i = 0; i < count; i++) {
      world.step(dt, now += stepMs);
      events.push(...world.drainCombatEvents());
    }
  }
  function shoot(ownerId, x, y, z = 0, angle = 0) {
    world.projectiles.push({ id: world.nextProjectileId++, ownerId, shot: new Projectile(x, y, z, angle,
      volley.projectileSpeed, volley.damage, volley.knockback) });
  }
  return { world, dummy, player, place, input, step, shoot, trace, events };
}

function forceActive(player, target, attack = BASIC_COMBO[0]) {
  Object.assign(player, { state: 'ATTACK_ACTIVE', stateTimer: attack.active, currentAttackData: attack,
    facingAngle: Math.atan2(target.pos.y - player.pos.y, target.pos.x - player.pos.x), hasHitCurrentSwing: false });
}

export function simultaneous({ tick = 0, reversedIds = false, reversedJoin = false, mirror = false,
  count = 2, lethal = true, encounterFirst, mixed = false, arrival = [0, 0] } = {}) {
  const ids = Array.from({ length: count }, (_, index) => String.fromCharCode(97 + index));
  if (reversedIds) ids.reverse();
  const game = arena(reversedJoin ? ids.toReversed() : ids, tick);
  const { player, input, step, place, events, world } = game;
  const positions = count === 2 ? [[510, 360], [590, 360]] : [
    [510, 360], [584, 360], [548, 422], [547, 294],
  ];
  for (const [index, id] of ids.entries()) {
    const [x, y] = positions[index];
    place(id, mirror ? WORLD_SIZE.width - x : x, y, mixed && index === 1 ? 35 : 0);
    if (lethal) player(id).hp = 15;
  }
  if (encounterFirst !== undefined) {
    assert.equal(count, 2);
    const receive = world.resolveMelee.bind(world);
    const updateDummy = world.updateDummy.bind(world);
    const waiting = [];
    world.resolveMelee = (id) => waiting.push(id);
    world.updateDummy = (seconds) => {
      if (waiting.length === 2 && waiting[1] === ids[encounterFirst]) waiting.reverse();
      for (const id of waiting.splice(0)) receive(id);
      updateDummy(seconds);
    };
  }
  for (let elapsed = 0; elapsed <= Math.max(...arrival) + 13; elapsed++) {
    for (const [index, id] of ids.entries()) {
      if ((arrival[index] ?? 0) === elapsed) input(id, 'ATTACK', player(ids[(index + 1) % count]).pos);
    }
    step();
  }
  const roles = Object.fromEntries(ids.map((id, index) => [id, String.fromCharCode(65 + index)]));
  const hits = events.filter((event) => event.type === 'MELEE_HIT');
  return { first: roles[hits[0]?.attackerId] ?? 'none',
    hits: hits.map(({ tick, attackerId, targetId, damage }) => ({ tick, from: roles[attackerId], to: roles[targetId], damage })),
    hp: ids.map((id) => player(id).hp),
    interruptions: game.trace.read().filter((row) => row.stage === 'interrupted').length };
}

export function comboTrial({ air, distance, defense, delayTicks }) {
  const game = arena(['a', 'b']);
  const { place, player, input, step, trace, events } = game;
  // Start both airborne for the aerial fixture. XY/Z evolve normally afterwards.
  place('a', 400, 360, air ? 80 : 0);
  place('b', 400 + distance, 360, air ? 80 : 0);
  input('b');
  const executedStages = [];
  const actionIds = [];
  let dashIssued = false, counterIssued = false, scheduled;
  for (let tick = 1; tick <= 135; tick++) {
    const a = player('a');
    const b = player('b');
    if (tick === 1 || (actionIds.length === executedStages.length && a.state === 'ATTACK_RECOVERY' &&
      a.stateTimer < 0.095 && actionIds.length < 3 && !scheduled)) scheduled = tick + delayTicks;
    if (scheduled === tick) {
      actionIds.push(input('a', 'ATTACK', b.pos));
      scheduled = undefined;
    }
    if (defense === 'dash' && !dashIssued && a.state === 'ATTACK_ACTIVE') {
      dashIssued = true;
      input('b', 'DASH', a.pos, { x: 1, y: 0 });
    }
    if (defense === 'counter' && !counterIssued && a.state === 'ATTACK_STARTUP') {
      counterIssued = true;
      input('b', 'ATTACK', a.pos);
    }
    step();
    const executed = trace.read().findLast((row) => row.playerId === 'a' && row.stage === 'executed');
    if (executed?.tick === game.world.currentTick && executed.origin.type === 'ATTACK') {
      const airStage = AIR_COMBO.indexOf(a.currentAttackData);
      const groundStage = BASIC_COMBO.indexOf(a.currentAttackData);
      if (airStage !== -1 || groundStage !== -1) executedStages.push({
        tick, air: airStage !== -1, stage: (airStage === -1 ? groundStage : airStage) + 1,
      });
    }
    if (actionIds.length >= 3 && (a.state === 'IDLE' || b.hp === 0) && !a.bufferedAction) break;
  }
  const log = trace.read();
  const executed = log.filter((row) => row.playerId === 'a' && row.stage === 'executed' && row.origin.type === 'ATTACK');
  const hits = events.filter((row) => row.attackerId === 'a' && row.targetId === 'b');
  const total = hits.reduce((sum, row) => sum + row.damage, 0);
  const sequenceMs = executed.length ? (game.world.currentTick - executed[0].tick + 1) * stepMs : null;
  return { air, distance, defense, delayTicks, attempts: actionIds.length, stages: executedStages,
    hits: hits.map(({ tick, damage }) => ({ tick, damage })), total, sequenceMs,
    damagePerSecond: sequenceMs ? total / (sequenceMs / 1000) : 0, expired: log.filter((row) => row.stage === 'expired').length,
    interrupted: log.filter((row) => row.stage === 'interrupted').length, defenderHp: player('b').hp };
}

function staggerTrial(kind, followup) {
  const game = arena(['a', 'b']);
  const { player, place, input, step, trace, events, world } = game;
  place('a', 400);
  place('b', 470);
  const subject = kind === 'parried' ? 'a' : 'b';
  input('a');
  input('b', kind === 'parried' ? 'PARRY' : undefined);
  forceActive(player('a'), player('b'));
  step();
  const contact = events[0];
  const other = subject === 'a' ? 'b' : 'a';
  let first;
  for (let i = 1; i <= 70 && first === undefined; i++) {
    if (i % 3 === 1) input(subject, followup === 'MOVE' ? undefined : followup, player(other).pos, { x: 1, y: 0 });
    step();
    if (followup === 'MOVE' ? player(subject).state === 'MOVE' :
      trace.read().some((row) => row.stage === 'executed' && row.tick > contact.tick && row.playerId === subject &&
        row.origin.type === followup)) first = world.currentTick;
  }
  return { kind, followup, contactTick: contact.tick, firstControlTick: first, lockMs: (first - contact.tick) * stepMs,
    hp: player(subject).hp, defenderCooldown: kind === 'parried' ? player('b').parryCooldownTimer : null };
}

function crowdControl({ spacing, parry }) {
  const game = arena(['a', 'b', 'c', 'd']);
  const { place, input, step, events, player, trace, world } = game;
  const attackers = ['a', 'c', 'd'];
  place('b', 620);
  for (const [i, id] of attackers.entries()) place(id, i === 1 ? 695 : 545, i === 2 ? 395 : 360);
  const states = [];
  for (let tick = 1; tick <= 125 && player('b').hp > 0; tick++) {
    for (const [i, id] of attackers.entries()) {
      if ((tick - 1 - i * spacing) % 30 === 0 && tick - 1 >= i * spacing) input(id, 'ATTACK', player('b').pos);
    }
    if (parry && tick % 8 === 6) input('b', 'PARRY', player('a').pos);
    else if (tick % 8 === 1) input('b', undefined, player('a').pos);
    step();
    states.push(player('b').state);
  }
  let longest = 0, current = 0;
  for (const state of states) {
    current = state === 'STAGGER' ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  const contacts = events.filter((row) => row.targetId === 'b');
  return { spacing, parry, hp: player('b').hp, ticks: world.currentTick, longestStaggerMs: longest * stepMs,
    attempts: trace.read().filter((row) => row.playerId === 'b' && row.stage === 'executed' && row.origin.type === 'PARRY').length,
    contacts: contacts.map(({ type, tick, damage, attackerId }) => ({ type, tick, damage, attackerId })) };
}

export function defenseTrial(kind, defense) {
  const game = arena(['a', 'b', 'c']);
  const { place, step, input, events, player, shoot, world } = game;
  place('a', 400);
  place('b', 476, 360, defense === 'high' ? 80 : 0);
  place('c', 527);
  input('a');
  input('c');
  input('b', defense === 'onContact' ? 'DASH' : defense === 'parry' ? 'PARRY' : undefined,
    player('a').pos, defense === 'onContact' ? { x: 0, y: 1 } : still);
  if (defense === 'onExpiry' || defense === 'alreadyDashing') {
    Object.assign(player('b'), { state: 'DASH', dashTimer: defense === 'onExpiry' ? dt : 3 * dt,
      dashDir: { x: 0, y: 1 }, dashCooldownTimer: 0.55 });
  }
  if (kind === 'melee' || kind === 'mixed') forceActive(player('a'), player('b'));
  if (kind === 'projectiles' || kind === 'mixed') {
    for (const y of [355, 360, 365]) shoot('a', 446, y);
  }
  step();
  const contactFrame = { hp: ['a', 'b', 'c'].map((id) => player(id).hp), state: player('b').state,
    pos: { ...player('b').pos }, cooldown: player('b').dashCooldownTimer, projectiles: world.projectiles.length };
  step(8);
  return { kind, defense, contactFrame, finalHp: ['a', 'b', 'c'].map((id) => player(id).hp),
    events: events.map(({ type, tick, attackerId, targetId, damage }) => ({ type, tick, attackerId, targetId, damage })) };
}

export function respawnTrial(defendBeforeDamage) {
  const game = arena(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
  const { world, player, place, input, step, events, shoot, trace } = game;
  const spawn = { ...player('a').pos };
  const nearbySpawns = [...world.players.entries()].filter(([id, { player }]) => id !== 'a' &&
    Math.hypot(player.pos.x - spawn.x, player.pos.y - spawn.y) < player.radius * 2).map(([id]) => id);
  const positions = [...world.players.keys()].slice(2);
  for (const [index, id] of positions.entries()) place(id, 975 + index * 30, 555);
  place('b', spawn.x + 63, spawn.y);
  player('a').hp = 15;
  input('b');
  input('a');
  forceActive(player('b'), player('a'));
  step();
  const defeat = world.currentTick;
  assert.equal(player('a').hp, 0);
  const deadRequest = input('a', 'DASH');
  step(35);
  shoot('b', spawn.x + 20, spawn.y, 0, Math.PI);
  step();
  const aliveAt = world.currentTick;
  const hpOnRespawn = player('a').hp;
  assert.equal(hpOnRespawn, 100);
  let post;
  if (defendBeforeDamage) post = input('a', 'DASH', player('b').pos, { x: 0, y: -1 });
  step();
  const damage = events.find((event) => event.targetId === 'a' && event.tick > aliveAt);
  if (!defendBeforeDamage) post = input('a', 'DASH', player('b').pos, { x: 0, y: -1 });
  step();
  return { defendBeforeDamage, defeat, aliveAt, hpOnRespawn, finalHp: player('a').hp,
    firstDamage: damage?.tick, damageDelayMs: damage && (damage.tick - aliveAt) * stepMs,
    dashDuringDefeatRejected: trace.read().some((row) => row.playerId === 'a' && row.origin?.id === deadRequest &&
      row.stage === 'rejected'), postRespawnDash: trace.read().some((row) => row.playerId === 'a' &&
      row.origin?.id === post && row.stage === 'executed'), nearbySpawns, respawnMs: (aliveAt - defeat) * stepMs };
}

function spawnPressure(defend) {
  const game = arena(['a', 'b']);
  const { place, player, input, step, world, events } = game;
  const spawn = { ...player('a').pos };
  place('b', spawn.x + 70, spawn.y);
  const deaths = [], respawns = [];
  let wasAlive = true;
  for (let index = 0; index < 720; index++) {
    const a = player('a'), b = player('b');
    if (index % 3 === 0 && a.hp > 0) {
      const sign = Math.sign(a.pos.x - b.pos.x);
      input('a', defend && (a.state === 'IDLE' || a.state === 'MOVE') ? 'DASH' : undefined,
        b.pos, defend ? { x: sign, y: 0 } : still);
      const closeEnough = Math.abs(a.pos.x - b.pos.x) <= 92;
      const attack = closeEnough && (b.state === 'IDLE' || b.state === 'MOVE' ||
        (b.state === 'ATTACK_RECOVERY' && b.stateTimer < 0.08));
      input('b', attack ? 'ATTACK' : undefined, a.pos, closeEnough ? still : { x: -sign, y: 0 });
    }
    step();
    if (wasAlive && player('a').hp === 0) deaths.push(world.currentTick);
    if (!wasAlive && player('a').hp > 0) respawns.push(world.currentTick);
    wasAlive = player('a').hp > 0;
  }
  const lifetimesMs = respawns.map((spawnTick, i) => deaths[i + 1] === undefined ? null : (deaths[i + 1] - spawnTick) * stepMs);
  const damage = events.filter((event) => event.attackerId === 'b').reduce((total, event) => total + (event.damage ?? 0), 0);
  return { defend, timeMs: world.currentTick * stepMs, deaths, respawns, lifetimesMs, damage, damagePerSecond: damage / 12,
    finalX: player('a').pos.x };
}

function respawnTogether() {
  const game = arena(['a', 'b', 'c', 'd']);
  const { place, input, player, events, step, world } = game;
  for (const [index, id] of ['a', 'b', 'c', 'd'].entries()) {
    place(id, [300, 900, 370, 970][index]);
    input(id);
  }
  player('c').hp = player('d').hp = 15;
  forceActive(player('a'), player('c'));
  forceActive(player('b'), player('d'));
  step();
  assert.equal(player('c').hp + player('d').hp, 0);
  step(35);
  const before = ['c', 'd'].map((id) => player(id).hp);
  step();
  return { hitTicks: events.map((event) => event.tick), before, aliveAt: world.currentTick,
    after: ['c', 'd'].map((id) => player(id).hp) };
}

function parryFollowup(kind) {
  const game = arena(['a', 'b', 'c']);
  const { player, place, input, events, step, trace } = game;
  place('a', 400);
  place('b', 475);
  place('c', 545);
  input('a');
  input('b', 'PARRY');
  input('c');
  forceActive(player('a'), player('b'));
  step();
  const cooldownAfterFirst = player('b').parryCooldownTimer;
  input('b', kind, player('a').pos, { x: 0, y: 1 });
  if (kind === 'PARRY') forceActive(player('c'), player('b'));
  step(15);
  return { kind, cooldownAfterFirst, executions: trace.read().filter((r) => r.playerId === 'b' && r.stage === 'executed')
    .map(({ tick, origin }) => [tick, origin.type]), contacts: events, hp: ['a', 'b', 'c'].map((id) => player(id).hp) };
}

function dashAtBoundary() {
  const game = arena(['a', 'b']);
  const { player, place, input, trace, step } = game;
  place('a', WORLD_SIZE.width - 40);
  place('b', WORLD_SIZE.width - 87, 360);
  input('a', 'DASH', player('b').pos, { x: 1, y: 0 });
  step();
  input('a', undefined, player('b').pos, { x: -1, y: 0 });
  step(5);
  const atBound = { x: player('a').pos.x, dir: player('a').dashDir.x };
  input('a', 'ATTACK', player('b').pos);
  step(12);
  const phases = trace.read().filter((row) => row.playerId === 'a' && row.stage === 'executed');
  return { atBound, phases, hp: player('b').hp };
}

function repeatedVolleys() {
  const game = arena(['a', 'b']);
  const { player, place, input, step, trace } = game;
  place('a', 400);
  place('b', 620);
  for (let tick = 1; tick <= 250; tick++) {
    if ([1, 61, 195].includes(tick)) input('a', 'SKILL_2', player('b').pos);
    step();
  }
  const stages = trace.read().filter((row) => row.origin?.type === 'SKILL_2' &&
    ['executed', 'spawned', 'projectileContact', 'expired'].includes(row.stage));
  return { stages, defenderHp: player('b').hp };
}

function shotsAcrossRespawn() {
  const game = arena(['a', 'b']);
  const { player, place, input, step, world } = game;
  place('a', 255, 170);
  place('b', 255, 240);
  input('a', 'SKILL_2', { x: 1000, y: 170 });
  input('b');
  step(7);
  player('a').hp = 15;
  forceActive(player('b'), player('a'));
  const before = world.projectiles.map((shot) => shot.id);
  step();
  assert.equal(player('a').hp, 0);
  step(36);
  return { before, after: world.projectiles.filter((shot) => shot.ownerId === 'a').map((shot) => shot.id), hp: player('a').hp };
}

function mixedDummy() {
  const game = arena(['a', 'b', 'c']);
  for (const [index, id] of ['a', 'b', 'c'].entries()) {
    game.place(id, 400 + index * 75);
    game.input(id);
  }
  const { dummy, player } = game;
  dummy.pos = { x: 430, y: 420 };
  dummy.state = 'ATTACK_ACTIVE';
  dummy.stateTimer = dt;
  dummy.facingAngle = -Math.PI / 2;
  forceActive(player('a'), player('b'));
  game.shoot('c', 518, 360, 0, Math.PI);
  game.step();
  return game.events.map(({ type, attackerId, targetId, tick, damage }) => ({ type, attackerId, targetId, tick, damage }));
}

export function balanceReport({ trials = 40, seed = 2025 } = {}) {
  const playerRules = new Player(0, 0);
  const random = seededRandom(seed);
  const offsets = Array.from({ length: trials }, () => Math.floor(random() * 100_000));
  const cases = [
    ['alternating', (i) => ({ tick: i })],
    ['fixed-even', (i) => ({ tick: i * 2 })],
    ['fixed-odd', (i) => ({ tick: i * 2 + 1 })],
    ['fixed-even-swap-id', (i) => ({ tick: i * 2, reversedIds: true })],
    ['fixed-even-swap-join', (i) => ({ tick: i * 2, reversedJoin: true })],
    ['fixed-even-mirror', (i) => ({ tick: i * 2, mirror: true })],
    ['seeded-phases', (i) => ({ tick: offsets[i] })],
    ['one-tick-late-a', (i) => ({ tick: i, arrival: [1, 0] })],
    ['one-tick-late-b', (i) => ({ tick: i, arrival: [0, 1] })],
    ['fixed-encounter-rotation', (i) => ({ tick: i * 2, encounterFirst: i % 2 })],
  ];
  const ordering = cases.map(([name, options]) => {
    const counts = { A: 0, B: 0, none: 0 };
    const rounds = Array.from({ length: trials }, (_, i) => {
      const config = options(i);
      const round = simultaneous(config);
      counts[round.first]++;
      return { config, ...round };
    });
    return { name, counts, rounds };
  });
  const combo = [];
  for (const air of [false, true]) for (const distance of [60, 100, 130]) {
    for (const defense of ['none', 'dash', 'counter']) for (const delayTicks of [0, 3, 6]) {
      combo.push(comboTrial({ air, distance, defense, delayTicks }));
    }
  }
  return { seed, trials, simulationHz: SIMULATION_HZ, rules: {
    ground: BASIC_COMBO, air: AIR_COMBO, dummy: DUMMY_ATTACK, parry: PARRY_CONFIG, volley, projectile: PROJECTILE_CONFIG,
    dash: { speed: playerRules.dashSpeed, duration: playerRules.dashDuration, cooldown: playerRules.dashCooldown },
    comboWindow: playerRules.comboResetWindow, buffer: ACTION_BUFFER_SECONDS,
    parriedStagger: PVP_PARRY_STAGGER_SECONDS, respawn: PLAYER_RESET_SECONDS,
  }, ordering, contacts: {
    nonLethal: simultaneous({ lethal: false }), mixed: simultaneous({ mixed: true, lethal: false }),
    three: [0, 1, 2].map((tick) => simultaneous({ count: 3, lethal: false, tick })),
    four: [0, 1, 2, 3].map((tick) => simultaneous({ count: 4, lethal: false, tick })), mixedDummy: mixedDummy(),
  }, combo, stagger: ['ordinary', 'parried'].flatMap((kind) => ['MOVE', 'ATTACK', 'DASH', 'PARRY'].map((action) => staggerTrial(kind, action))),
  crowd: [5, 8, 12].flatMap((spacing) => [false, true].map((parry) => crowdControl({ spacing, parry }))),
  defenses: ['melee', 'projectiles', 'mixed'].flatMap((kind) => ['neutral', 'onContact', 'alreadyDashing',
    'onExpiry', 'high', 'parry'].map((defense) => defenseTrial(kind, defense))),
  parryFollowups: ['PARRY', 'ATTACK', 'DASH'].map(parryFollowup), dashAtBoundary: dashAtBoundary(), repeatedVolleys: repeatedVolleys(),
  respawn: [false, true].map(respawnTrial), respawnTogether: respawnTogether(), shotsAcrossRespawn: shotsAcrossRespawn(),
  spawnPressure: [false, true].map(spawnPressure) };
}

async function main() {
  const { values } = parseArgs({ options: {
    ...Object.fromEntries(['trials', 'seed', 'output', 'players', 'tick', 'ordering', 'arrival-a', 'arrival-b']
      .map((key) => [key, { type: 'string' }])),
    'swap-id': { type: 'boolean' }, 'swap-join': { type: 'boolean' }, mirror: { type: 'boolean' },
  } });
  const trials = Number(values.trials ?? 40);
  const seed = Number(values.seed ?? 2025);
  if (!Number.isInteger(trials) || trials < 1 || trials > 1000) throw new RangeError('Expected 1–1000 trials');
  if (!Number.isInteger(seed) || seed < 0 || seed > 2 ** 32 - 1) throw new RangeError('Invalid seed');
  const directory = values.output ?? 'benchmarks/results/phase25e/balance';
  const report = balanceReport({ trials, seed });
  if (['players', 'tick', 'ordering', 'arrival-a', 'arrival-b', 'swap-id', 'swap-join', 'mirror'].some((key) => values[key] !== undefined)) {
    const whole = (key, fallback, min, max) => {
      const number = Number(values[key] ?? fallback);
      if (!Number.isInteger(number) || number < min || number > max) throw new RangeError(`Invalid --${key}`);
      return number;
    };
    const count = whole('players', 2, 2, 4);
    const ordering = values.ordering ?? 'server';
    if (!['server', 'encounter-A', 'encounter-B'].includes(ordering) || (ordering !== 'server' && count !== 2)) {
      throw new RangeError('Expected server, or encounter-A|encounter-B with two players');
    }
    const config = { count, tick: whole('tick', 0, 0, 1_000_000), reversedIds: values['swap-id'],
      reversedJoin: values['swap-join'], mirror: values.mirror,
      arrival: [whole('arrival-a', 0, 0, 30), whole('arrival-b', 0, 0, 30)],
      encounterFirst: ordering === 'server' ? undefined : ordering === 'encounter-A' ? 0 : 1 };
    report.selectedFixture = { config, result: simultaneous(config) };
  }
  const headers = ['Series', 'A first', 'B first', 'No contact', 'Trials'];
  const rows = report.ordering.map(({ name, counts }) => [name, counts.A, counts.B, counts.none, trials]);
  const comboHeader = ['Air start', 'Distance', 'Defense', 'Delay ticks', 'Stages', 'Hits', 'HP lost', 'DPS', 'Ended ms'];
  const comboRows = report.combo.map((row) => [row.air, row.distance, row.defense, row.delayTicks, row.stages.length,
    row.hits.length, row.total, row.damagePerSecond.toFixed(2), row.sequenceMs?.toFixed(1)]);
  const markdown = (head, body) => [head, head.map(() => '---'), ...body].map((row) => `| ${row.join(' | ')} |`).join('\n');
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'balance.json'), JSON.stringify(report, null, 2) + '\n'),
    writeFile(join(directory, 'ordering.csv'), [headers, ...rows].map((row) => row.join(',')).join('\n') + '\n'),
    writeFile(join(directory, 'combo.csv'), [comboHeader, ...comboRows].map((row) => row.join(',')).join('\n') + '\n'),
    writeFile(join(directory, 'balance.md'), `# Controlled PvP fixtures\n\n${markdown(headers, rows)}\n\n${markdown(comboHeader, comboRows)}\n`),
  ]);
  console.log(`${report.ordering.length * trials} same-tick and shifted-arrival fixtures plus ${report.combo.length} combo fixtures → ${directory}`);
}

if (import.meta.main) await main();
