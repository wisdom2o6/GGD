import { GameWorld } from '../../src/server/GameWorld.ts';
import { SIMULATION_HZ, WORLD_SIZE } from '../../src/shared/config.ts';
import { PROTOCOL_VERSION } from '../../src/shared/protocol.ts';

const DT = 1 / SIMULATION_HZ;
const STEP_MS = DT * 1000;
const positions = { A: 300, B: 375, C: 450 };

export function simulateFairnessRound({
  roles = ['A', 'B'], order = roles, ids = { A: 'a', B: 'b', C: 'c' }, offset = 0,
  lethal = false, arrivals = { A: 0, B: 0 }, parry = false,
} = {}) {
  const world = new GameWorld('PVP');
  const events = [];
  const interrupted = new Set();
  const defeats = new Set();
  const actions = new Set();
  const roleFromId = new Map(Object.entries(ids).map(([role, id]) => [id, role]));
  const raw = (role) => world.players.get(ids[role]).player;
  for (const role of order) {
    world.spawn(ids[role]);
    raw(role).pos = { x: positions[role], y: 300 };
    if (lethal) raw(role).hp = 15;
  }
  const lastArrival = Math.max(...Object.values(arrivals));
  for (let tick = 1; tick <= offset + lastArrival + 14; tick++) {
    for (const role of roles) {
      if (tick !== offset + (arrivals[role] ?? 0) + 1) continue;
      const target = role === 'B' ? 'A' : 'B';
      const action = parry && role === 'B' ? 'PARRY' : 'ATTACK';
      actions.add(role);
      world.setInput(ids[role], {
        version: PROTOCOL_VERSION, type: 'input', seq: 0, move: { x: 0, y: 0 },
        aim: { x: positions[target] / WORLD_SIZE.width, y: 300 / WORLD_SIZE.height },
        action: { id: 0, type: action },
      }, (tick - 1) * STEP_MS);
    }
    const before = new Set(roles.filter((role) => raw(role).state.startsWith('ATTACK')));
    world.step(DT, tick * STEP_MS);
    for (const role of roles) {
      if (before.has(role) && raw(role).state === 'STAGGER') interrupted.add(role);
      if (raw(role).hp === 0) defeats.add(role);
    }
    for (const event of world.drainCombatEvents()) {
      events.push({
        tick: event.tick, attacker: roleFromId.get(event.attackerId), target: roleFromId.get(event.targetId),
        type: event.type, damage: event.damage,
      });
    }
  }
  return {
    requestedActions: [...actions], events, interrupted: [...interrupted], defeats: [...defeats],
    hp: Object.fromEntries(roles.map((role) => [role, raw(role).hp])),
  };
}

function cohort(roundOptions, offsets) {
  const wins = { A: 0, B: 0, none: 0 };
  for (const offset of offsets) {
    const round = simulateFairnessRound({ ...roundOptions, offset });
    wins[round.events.find((event) => event.type === 'MELEE_HIT')?.attacker ?? 'none']++;
  }
  return wins;
}

export function fairnessReport() {
  const offsets = Array.from({ length: 40 }, (_, index) => index);
  const fixedParity = offsets.map((index) => index * 2);
  const delays = [25, 50, 100].map((requestedMs) => {
    const ticks = Math.ceil(requestedMs / STEP_MS);
    return {
      requestedMs, ticks, injectedMs: ticks * STEP_MS,
      delayedA: cohort({ lethal: true, arrivals: { A: ticks, B: 0 } }, offsets),
      delayedB: cohort({ lethal: true, arrivals: { A: 0, B: ticks } }, offsets),
    };
  });
  return {
    simulationHz: SIMULATION_HZ,
    simultaneous: simulateFairnessRound(),
    simultaneousLethal: simulateFairnessRound({ lethal: true }),
    parryAtContact: simulateFairnessRound({ parry: true, arrivals: { A: 0, B: 5 } }),
    lateParry: simulateFairnessRound({ parry: true, arrivals: { A: 0, B: 7 } }),
    earlyParry: simulateFairnessRound({ parry: true, arrivals: { A: 12, B: 0 } }),
    twoAttackersOneDefender: simulateFairnessRound({ roles: ['A', 'B', 'C'], parry: true, arrivals: { A: 0, B: 5, C: 0 } }),
    firstHitOutOf40: {
      alternatingParity: cohort({ lethal: true }, offsets),
      reversedConnection: cohort({ lethal: true, order: ['B', 'A'] }, offsets),
      fixedParity: cohort({ lethal: true }, fixedParity),
      fixedParityReverseConnection: cohort({ lethal: true, order: ['B', 'A'] }, fixedParity),
      fixedParitySwapIds: cohort({ lethal: true, ids: { A: 'b', B: 'a' } }, fixedParity),
    },
    delays,
  };
}

if (import.meta.main) console.log(JSON.stringify(fairnessReport(), null, 2));
