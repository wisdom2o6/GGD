import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { GameWorld } from '../src/server/GameWorld.ts';
import { REALM_CODES, cultivationBonus, nextCultivation, unlockedMeridians } from '../src/shared/cultivation.ts';
import { cultivationView, parseCultivationClient, parseCultivationServer } from '../src/shared/cultivationProtocol.ts';
import { effectiveStats, type CharacterProgress } from '../src/shared/rpg.ts';

test('one canonical sequence covers all 27 positions, both breakthroughs and the cap', () => {
  const steps = REALM_CODES.flatMap(realm => Array.from({ length: 9 }, (_, stage) => ({ realm, stage: stage + 1 })));
  steps.forEach((source, index) => assert.deepEqual(nextCultivation(source)?.next, steps[index + 1]));
  assert.deepEqual(nextCultivation(steps[0])?.costs, { level: 2, herb: 1, core: 0, stones: '5' });
  assert.deepEqual(nextCultivation(steps[7])?.costs, { level: 4, herb: 3, core: 0, stones: '19' });
  assert.deepEqual(nextCultivation(steps[8])?.costs, { level: 10, herb: 5, core: 2, stones: '30' });
  assert.deepEqual(nextCultivation(steps[17])?.costs, { level: 20, herb: 10, core: 3, stones: '60' });
  assert.equal(nextCultivation({ realm: 'QI_REFINING', stage: 10 }), undefined);
  assert.deepEqual(cultivationBonus(steps[26]), { maxHp: 98, maxMp: 62, attack: 17, defense: 10 });
  assert.deepEqual(unlockedMeridians(steps[1]), ['dan-dien', 'nham-mach']);
  assert.equal(unlockedMeridians(steps[26]).length, 6);
});

test('cultivation messages carry source only and server view exposes costs, gains and meridians', () => {
  const source = { realm: 'QI_REFINING', stage: 1 } as const;
  const command = { version: 1, type: 'cultivation_advance', requestId: randomUUID(), config: 1, source };
  assert.deepEqual(parseCultivationClient(command), command);
  for (const patch of [{ stage: 2 }, { target: source }, { wallet: '500' }, { characterId: randomUUID() },
    { x: 1260 }, { config: 0 }, { source: { ...source, stage: 0 } }, { source: { realm: 'invalid', stage: 2 } }]) {
    assert.equal(parseCultivationClient({ ...command, ...patch }), null);
  }
  const frame = { version: 1, type: 'cultivation_state', view: cultivationView(source) };
  assert.deepEqual(parseCultivationServer(frame)?.type, 'cultivation_state');
  assert.equal(parseCultivationServer({ ...frame, view: { ...frame.view, unlocked: ['chu-thien'] } }), undefined);
});

const base = { baseHp: 100, baseMp: 30, baseAttack: 10, baseDefense: 5, criticalRate: 0, criticalDamage: 1.5, moveSpeed: 360 };
const stageOne: CharacterProgress = { name: 'Kiếm Vân', realm: 'Luyện Khí', realmCode: 'QI_REFINING', realmStage: 1,
  level: 1, experience: '0', nextLevelExp: '40', base, effective: effectiveStats(base, 1) };

test('cultivation supplies actual forest damage, defense and persistently derived maxima without a refill', () => {
  const fight = (stage: number) => {
    const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
    world.spawn('sword', { x: 660, y: 460 }, { ...stageOne, realmStage: stage });
    world.setInput('sword', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
      aim: { x: 1, y: 460 / 2400 }, action: { id: 0, type: 'ATTACK' } }, 0);
    for (let tick = 0; tick < 50; tick++) world.step(1 / 60, tick * 1000 / 60);
    return world.snapshot(1000);
  };
  const first = fight(1);
  const fourth = fight(4);
  assert.equal(first.enemies![0].hp - fourth.enemies![0].hp, 1);
  assert.equal(fourth.players[0].maxHp! - fourth.players[0].hp! + 1, first.players[0].maxHp! - first.players[0].hp!);
  const world = new GameWorld('PVE', undefined, undefined, undefined, { forest: true });
  world.spawn('sword', { x: 1260, y: 595 }, stageOne);
  assert.equal(world.canCultivate('sword'), true);
  world.updateCultivation('sword', { realm: 'QI_REFINING', stage: 2 }, 'Luyện Khí');
  world.updateEquipment('sword', { maxMp: 20, attack: 5 });
  world.updateProgress('sword', { level: 2, experience: '0' });
  const [state] = world.snapshot(0).players;
  assert.deepEqual([state.hp, state.maxHp, state.rpg?.mp, state.rpg?.maxMp], [100, 109, 30, 56]);
  assert.equal(world.progression('sword')?.effective.attack, 17);
  world.updateEquipment('sword', {});
  assert.equal(world.snapshot(0).players[0].rpg?.maxMp, 36);
  assert.equal(world.snapshot(0).players[0].rpg?.mp, 30);
  world.spawn('remote', { x: 340, y: 385 }, stageOne);
  assert.equal(world.canCultivate('remote'), false);
  world.setInput('sword', { version: 1, type: 'input', seq: 0, move: { x: 0, y: 0 },
    aim: { x: 1, y: 0.3 }, action: { id: 0, type: 'ATTACK' } }, 0);
  world.step(1 / 60, 0);
  assert.equal(world.canCultivate('sword'), false);
  const arena = new GameWorld();
  arena.spawn('sword', undefined, { ...stageOne, realmStage: 9 });
  assert.equal(arena.snapshot(0).players[0].maxHp, 100);
});
