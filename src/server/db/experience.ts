import { awardExperience, type Progress } from '../../shared/rpg.ts';
import { DatabaseError, type SqlExecutor } from './database.ts';

export interface CharacterScope { characterId: string; accountId: string; mapId: string }
export interface ExperienceReward extends CharacterScope { eventId: string; amount: bigint; expected: Progress }

export const scopeParameters = (scope: CharacterScope) => [scope.characterId, scope.accountId, scope.mapId];

export async function lockExperienceCharacter(client: SqlExecutor, scope: CharacterScope) {
  const { rows } = await client.query<Progress>(`SELECT level, experience FROM characters
    WHERE id = $1 AND account_id = $2 AND map_id = $3 FOR NO KEY UPDATE`, scopeParameters(scope));
  return rows[0];
}

// Caller holds the scoped character row lock for the whole transaction.
export async function writeExperience(client: SqlExecutor, input: ExperienceReward, row: Progress) {
  const { rows: [previous] } = await client.query<{ character_id: string; experience_awarded: string }>(
    'SELECT character_id, experience_awarded FROM character_experience_rewards WHERE event_id = $1', [input.eventId]);
  if (previous) {
    return previous.character_id === input.characterId && previous.experience_awarded === input.amount.toString()
      ? { progress: row, inserted: false } : undefined;
  }
  if (row.level !== input.expected.level || row.experience !== input.expected.experience) return;
  const progress = awardExperience(row, input.amount);
  const { rowCount } = await client.query(`INSERT INTO character_experience_rewards
    (event_id, character_id, experience_awarded) VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING`,
  [input.eventId, input.characterId, input.amount.toString()]);
  if (!rowCount) return;
  const update = await client.query(`UPDATE characters SET level = $4, experience = $5, updated_at = NOW()
    WHERE id = $1 AND account_id = $2 AND map_id = $3 AND level = $6 AND experience = $7`,
  [...scopeParameters(input), progress.level, progress.experience, row.level, row.experience]);
  if (update.rowCount !== 1) throw new DatabaseError('REWARD_CONFLICT');
  return { progress, inserted: true };
}
