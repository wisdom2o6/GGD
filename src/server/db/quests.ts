import { insertDrops, readInventory } from './inventory.ts';
import type { LootOutcome } from '../characters/loot.ts';
import type { InventoryView } from '../../shared/items.ts';
import { randomUUID } from 'node:crypto';
import type { QuestOperation } from '../../shared/questProtocol.ts';
import { isQuestId, nextObjective, QUEST_IDS, QUESTS, validCounts, type Objective, type QuestId, type QuestJournal } from '../../shared/quests.ts';
import { type Progress } from '../../shared/rpg.ts';
import type { EnemyDefinitionId } from '../../shared/worldMap.ts';
import { DatabaseError, type Database, type SqlExecutor } from './database.ts';
import { lockExperienceCharacter, scopeParameters, writeExperience, type CharacterScope, type ExperienceReward } from './experience.ts';

interface QuestRow {
  quest_id: QuestId; objective_counts: number[]; completion_event_id: string; completed: boolean;
}

async function readRows(client: SqlExecutor, characterId: string) {
  const { rows } = await client.query<QuestRow>(`SELECT quest_id, objective_counts, completion_event_id,
    completed_at IS NOT NULL AS completed FROM character_quests WHERE character_id = $1`, [characterId]);
  const known = rows.filter(row => isQuestId(row.quest_id));
  if (known.some(row => !validCounts(row.quest_id, row.objective_counts) ||
      (row.completed && nextObjective(row.quest_id, row.objective_counts) >= 0))) throw new DatabaseError('QUEST_STATE');
  return new Map(known.map(row => [row.quest_id, row]));
}

function journal(rows: Map<QuestId, QuestRow>): QuestJournal {
  return QUEST_IDS.flatMap<QuestJournal[number]>(id => {
    const row = rows.get(id);
    if (row) return [{ id, counts: row.objective_counts, state: row.completed ? 'COMPLETED' :
      nextObjective(id, row.objective_counts) < 0 ? 'READY' : 'ACTIVE' }];
    if (!QUESTS[id].requires.every(required => rows.get(required)?.completed)) return [];
    return [{ id, state: 'AVAILABLE', counts: QUESTS[id].objectives.map(() => 0) }];
  });
}

async function advance(client: SqlExecutor, characterId: string, rows: Map<QuestId, QuestRow>,
  matches: (objective: Objective) => boolean) {
  for (const [id, row] of rows) {
    if (row.completed) continue;
    const index = nextObjective(id, row.objective_counts);
    if (index < 0) continue;
    const objective = QUESTS[id].objectives[index];
    if (!matches(objective)) continue;
    const counts = [...row.objective_counts];
    counts[index] = objective.kind === 'interact' ? objective.count : counts[index] + 1;
    const update = await client.query(`UPDATE character_quests SET objective_counts = $3
      WHERE character_id = $1 AND quest_id = $2 AND completed_at IS NULL`, [characterId, id, JSON.stringify(counts)]);
    if (update.rowCount !== 1) throw new DatabaseError('QUEST_CONFLICT');
    row.objective_counts = counts;
  }
}

export interface QuestResult { journal: QuestJournal; progress?: Progress; amount?: bigint; inventory?: InventoryView }
export interface DefeatCredit { enemy: EnemyDefinitionId; map: string; accepted: readonly QuestId[] }

export function createQuestRepository(db: Database) {
  return {
    load(scope: CharacterScope, signal: AbortSignal) {
      return db.transaction(async client => {
        const { rowCount } = await client.query('SELECT 1 FROM characters WHERE id = $1 AND account_id = $2 AND map_id = $3',
          scopeParameters(scope));
        if (!rowCount) return;
        return journal(await readRows(client, scope.characterId));
      }, { signal, background: true });
    },
    act(scope: CharacterScope, expected: Progress, action: QuestOperation, authorized: () => boolean, signal: AbortSignal, reconcile = false) {
      return db.transaction(async (client): Promise<QuestResult | undefined> => {
        const progress = await lockExperienceCharacter(client, scope);
        if (!progress) return;
        const rows = await readRows(client, scope.characterId);
        if (action.operation === 'interact') {
          if (!authorized()) return;
          await advance(client, scope.characterId, rows, objective => objective.kind === 'interact' && objective.target === action.target);
          return { journal: journal(rows) };
        }
        const definition = QUESTS[action.quest];
        const row = rows.get(action.quest);
        if (action.operation === 'accept') {
          if (definition.giver !== action.target) return;
          if (row) return { journal: journal(rows) };
          if (!authorized() || !definition.requires.every(id => rows.get(id)?.completed)) return;
          const counts = definition.objectives.map(() => 0);
          // Monster lives use UUID v4. Quest completions have their own checked UUID v8 namespace.
          const id = randomUUID();
          const event = id.slice(0, 14) + '8' + id.slice(15);
          await client.query(`INSERT INTO character_quests (character_id, quest_id, objective_counts, completion_event_id)
            VALUES ($1, $2, $3, $4)`, [scope.characterId, action.quest, JSON.stringify(counts), event]);
          return { journal: journal(await readRows(client, scope.characterId)) };
        }
        if (definition.turnIn !== action.target || !row) return;
        if (row.completed) {
          if (!reconcile) return { journal: journal(rows) };
          const { rowCount } = await client.query(`SELECT 1 FROM character_experience_rewards
            WHERE event_id = $1 AND character_id = $2 AND experience_awarded = $3`,
          [row.completion_event_id, scope.characterId, definition.experience.toString()]);
          return rowCount ? { journal: journal(rows), progress, amount: definition.experience } : undefined;
        }
        if (!authorized() || nextObjective(action.quest, row.objective_counts) >= 0) return;
        const result = await writeExperience(client, {
          ...scope, expected, eventId: row.completion_event_id, amount: definition.experience,
        }, progress);
        if (!result?.inserted) return;
        const update = await client.query(`UPDATE character_quests SET completed_at = clock_timestamp()
          WHERE character_id = $1 AND quest_id = $2 AND completed_at IS NULL`, [scope.characterId, action.quest]);
        if (update.rowCount !== 1) throw new DatabaseError('QUEST_CONFLICT');
        row.completed = true;
        return { journal: journal(rows), progress: result.progress, amount: definition.experience };
      }, { signal, background: true, uncertainCommitCode: 'QUEST_COMMIT_UNKNOWN' });
    },
    rewardDefeat(input: ExperienceReward, credit: DefeatCredit, signal: AbortSignal, loot?: LootOutcome) {
      return db.transaction(async (client): Promise<QuestResult | undefined> => {
        const current = await lockExperienceCharacter(client, input);
        if (!current) return;
        const result = await writeExperience(client, input, current);
        if (!result) return;
        const rows = await readRows(client, input.characterId);
        if (result.inserted) {
          if (loot) await insertDrops(client, input.characterId, input.eventId, loot);
          // The monster ledger insert also fences objective credit in the same transaction.
          const eligible = new Map([...rows].filter(([id]) => credit.accepted.includes(id)));
          await advance(client, input.characterId, eligible, objective =>
            objective.kind === 'defeat' && (typeof objective.enemy === 'string' ? objective.enemy === credit.enemy : objective.enemy.includes(credit.enemy)) && objective.map === credit.map);
        }
        return { journal: journal(rows), progress: result.progress, amount: input.amount,
          ...(loot ? { inventory: await readInventory(client, input.characterId) } : {}) };
      }, { signal, background: true, uncertainCommitCode: 'REWARD_COMMIT_UNKNOWN' });
    },
  };
}

export type QuestRepository = ReturnType<typeof createQuestRepository>;
