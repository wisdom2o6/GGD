import { PROTOCOL_VERSION } from './protocol.ts';
import { isQuestId, isTargetId, nextObjective, QUEST_IDS, validCounts, type QuestId, type QuestJournal, type TargetId } from './quests.ts';

export const AUTH_QUEST_PROTOCOL = 'ggd-auth-character-v1-compact-quests-1';

export type QuestOperation =
  | { operation: 'interact'; target: TargetId }
  | { operation: 'accept' | 'turn_in'; target: TargetId; quest: QuestId };
export type QuestClientMessage = { version: 1; type: 'quest_action'; requestId: number } & QuestOperation;
export type QuestServerMessage = { version: 1; requestId?: number } & (
  { type: 'quest_state'; journal: QuestJournal; target?: TargetId } |
  { type: 'quest_rejected'; reason: 'DENIED' | 'BUSY' | 'UNAVAILABLE' }
);

function isRequestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function parseQuestClient(value: Record<string, unknown> | undefined): QuestClientMessage | null | undefined {
  if (value?.type !== 'quest_action') return;
  if (value.version !== PROTOCOL_VERSION || !isTargetId(value.target) || !isRequestId(value.requestId)) return null;
  const { target, operation, quest } = value;
  const base = { version: PROTOCOL_VERSION, type: 'quest_action', target, requestId: value.requestId } as const;
  if (operation === 'interact' && Object.keys(value).length === 5) return { ...base, operation };
  if ((operation === 'accept' || operation === 'turn_in') && Object.keys(value).length === 6 && isQuestId(quest)) {
    return { ...base, operation, quest };
  }
  return null;
}

export function parseQuestServer(value: Record<string, unknown> | undefined): QuestServerMessage | undefined {
  if (value?.version !== PROTOCOL_VERSION || (value.requestId !== undefined && !isRequestId(value.requestId))) return;
  if (value.type === 'quest_rejected' && Object.keys(value).length === (value.requestId === undefined ? 3 : 4) &&
      (value.reason === 'DENIED' || value.reason === 'BUSY' || value.reason === 'UNAVAILABLE')) {
    return { version: PROTOCOL_VERSION, type: 'quest_rejected', reason: value.reason, requestId: value.requestId };
  }
  if (value.type !== 'quest_state' || !Array.isArray(value.journal) || value.journal.length > QUEST_IDS.length ||
      (value.target !== undefined && !isTargetId(value.target))) return;
  const seen = new Set<QuestId>();
  for (const entry of value.journal as unknown[]) {
    if (!entry || typeof entry !== 'object') return;
    const { id, state, counts } = entry as Record<string, unknown>;
    if (!isQuestId(id) || !validCounts(id, counts) || seen.has(id)) return;
    const complete = nextObjective(id, counts) === -1;
    if (!(state === 'AVAILABLE' && counts.every(n => n === 0)) &&
        !(state === 'ACTIVE' && !complete) && !((state === 'READY' || state === 'COMPLETED') && complete)) return;
    seen.add(id);
  }
  return { version: PROTOCOL_VERSION, type: 'quest_state', journal: value.journal as QuestJournal, target: value.target, requestId: value.requestId };
}
