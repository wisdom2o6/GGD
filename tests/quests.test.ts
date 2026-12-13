import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapPoint } from '../src/client/camera.ts';
import { GameWorld } from '../src/server/GameWorld.ts';
import { INTERACTABLES, nearestInteraction, nextObjective, withinInteraction } from '../src/shared/quests.ts';
import { parseQuestClient, parseQuestServer } from '../src/shared/questProtocol.ts';
import { effectiveStats } from '../src/shared/rpg.ts';
import { JADE_FOREST } from '../src/shared/worldMap.ts';

test('interaction resolves authoritative position, range, altitude, HP and map', () => {
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  const npc = INTERACTABLES['moc-linh'];
  world.spawn('near', { x: npc.x, y: npc.y + npc.radius });
  world.spawn('far', { x: npc.x, y: npc.y + npc.radius + .1 });
  assert(world.canInteract('near', 'moc-linh'));
  assert(!world.canInteract('far', 'moc-linh'));
  assert(!world.canInteract('missing', 'moc-linh'));
  assert(!withinInteraction('COMBAT_ARENA', 'moc-linh', { ...npc, hp: 1, z: 0 }));
  assert(!withinInteraction(JADE_FOREST.code, 'moc-linh', { ...npc, hp: 0, z: 0 }));
  assert(!withinInteraction(JADE_FOREST.code, 'moc-linh', { ...npc, hp: 1, z: 25 }));
  assert.equal(nearestInteraction({ x: 360, y: 460, hp: 100, z: 0 }), 'guide-station');
});

test('quest control rejects unknown target, client progress, invalid correlation and impossible journal', () => {
  const base = { version: 1, type: 'quest_action', requestId: 0, operation: 'accept', quest: 'Q001', target: 'moc-linh' };
  assert.deepEqual(parseQuestClient(base), base);
  for (const patch of [{ target: 'prototype' }, { quest: '4' }, { counts: [99] }, { characterId: 'other' },
    { x: 360 }, { requestId: -1 }]) assert.equal(parseQuestClient({ ...base, ...patch }), null);
  const state = { version: 1, type: 'quest_state', requestId: 9, journal: [{ id: 'Q002', state: 'ACTIVE', counts: [2] }] };
  assert.deepEqual(parseQuestServer(state)?.type, 'quest_state');
  for (const entry of [{ id: 'Q002', state: 'ACTIVE', counts: [3] }, { id: 'Q001', state: 'COMPLETED', counts: [0] },
    { id: 'Q002', state: 'AVAILABLE', counts: [1] }]) assert.equal(parseQuestServer({ ...state, journal: [entry] }), undefined);
  assert.equal(parseQuestServer({ ...state, journal: [...state.journal, ...state.journal] }), undefined);
  assert.equal(nextObjective('Q002', [2]), 0);
  assert.equal(nextObjective('Q002', [3]), -1);
});

test('simultaneous attacks across lives credit only the controller landing each killing hit', () => {
  const defeated: { player: string; generation: string }[] = [];
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true,
    onDefeat: (player, generation) => defeated.push({ player, generation }) });
  const base = { baseHp: 100, baseMp: 100, baseAttack: 200, baseDefense: 5,
    criticalRate: 0, criticalDamage: 1.5, moveSpeed: 350 };
  const fighter = { name: 'Kiếm Lâm', realm: 'Luyện Khí', realmStage: 1, level: 1, experience: '0',
    nextLevelExp: '40', base, effective: effectiveStats(base, 1) };
  world.spawn('first', { x: 664, y: 460 });
  world.spawn('finisher', { x: 664, y: 460 }, fighter);
  world.spawn('east', { x: 1658, y: 455 }, fighter);
  for (const [id, y] of [['first', 460], ['finisher', 460], ['east', 455]] as const) {
    world.setInput(id, { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 }, aim: { x: 1, y: y / 2400 },
      action: { id: 0, type: 'ATTACK' } }, 0);
  }
  for (let i = 0; i < 20; i++) world.step(1 / 60, i * 1000 / 60);
  const lives = world.snapshot(1000).enemies!;
  assert.deepEqual(defeated, [{ player: 'finisher', generation: lives[0].generation },
    { player: 'east', generation: lives[2].generation }]);
});

test('minimap uses world dimensions, anchors points and letterboxes rectangular viewports', () => {
  assert.deepEqual(mapPoint({ x: 2400, y: 2400 }, JADE_FOREST, { width: 160, height: 160 }), { x: 160, y: 160 });
  assert.deepEqual(mapPoint({ x: 0, y: 0 }, JADE_FOREST, { width: 240, height: 120 }), { x: 60, y: 0 });
  assert.deepEqual(mapPoint({ x: 1200, y: 600 }, JADE_FOREST, { width: 240, height: 120 }), { x: 120, y: 30 });
});
