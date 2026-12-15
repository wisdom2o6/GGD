import { CULTIVATION_VERSION, isCultivationPosition, nextCultivation, unlockedMeridians, type CultivationPosition } from './cultivation.ts';
import { inventoryUuid } from './inventoryProtocol.ts';

export interface CultivationOrder {
  requestId: string;
  source: CultivationPosition;
  config: typeof CULTIVATION_VERSION;
}
export type CultivationAction = { type: 'cultivation_open' } | { type: 'cultivation_close' } |
  ({ type: 'cultivation_advance' } & CultivationOrder) | ({ type: 'cultivation_status' } & CultivationOrder);
export type CultivationClientMessage = { version: 1 } & CultivationAction;
export function cultivationView(current: CultivationPosition) {
  return { config: CULTIVATION_VERSION, current, next: nextCultivation(current) ?? null, unlocked: unlockedMeridians(current) } as const;
}
export type CultivationView = ReturnType<typeof cultivationView>;

const failures = ['DENIED', 'QUEST', 'LEVEL', 'MATERIALS', 'FUNDS', 'STALE', 'MAXIMUM', 'CONFLICT', 'BUSY',
  'UNCONFIRMED', 'NO_RECEIPT'] as const;
export type CultivationFailure = typeof failures[number];
export type CultivationServerMessage = { version: 1 } & (
  { type: 'cultivation_state'; view: CultivationView; opened?: true } |
  { type: 'cultivation_closed' } |
  { type: 'cultivation_result'; requestId: string } & (
    { status: 'committed'; destination: CultivationPosition } | { status: 'rejected'; reason: CultivationFailure }
  )
);

export function parseCultivationClient(value: Record<string, unknown> | undefined): CultivationClientMessage | null | undefined {
  const type = value?.type;
  if (type !== 'cultivation_open' && type !== 'cultivation_close' && type !== 'cultivation_advance' && type !== 'cultivation_status') return;
  if (value?.version !== 1) return null;
  const size = Object.keys(value).length;
  if (type === 'cultivation_open' || type === 'cultivation_close') return size === 2 ? { version: 1, type } : null;
  const { source, requestId, config } = value;
  if (size !== 5 || !isCultivationPosition(source) || !inventoryUuid(requestId) || config !== CULTIVATION_VERSION) return null;
  return { version: 1, type, source, requestId, config };
}

export function parseCultivationServer(value: Record<string, unknown> | undefined): CultivationServerMessage | undefined {
  if (value?.version !== 1) return;
  const { type } = value;
  if (type === 'cultivation_state') {
    const view = value.view as CultivationView | undefined;
    if (!view || view.config !== CULTIVATION_VERSION || !isCultivationPosition(view.current) ||
        (value.opened !== undefined && value.opened !== true)) return;
    const expected = cultivationView(view.current);
    if (JSON.stringify(view.next) !== JSON.stringify(expected.next) ||
        JSON.stringify(view.unlocked) !== JSON.stringify(expected.unlocked)) return;
    return { version: 1, type, view, opened: value.opened };
  }
  if (type === 'cultivation_closed') return { version: 1, type };
  if (type !== 'cultivation_result' || !inventoryUuid(value.requestId)) return;
  if (value.status === 'committed' && isCultivationPosition(value.destination)) {
    return { version: 1, type, requestId: value.requestId, status: 'committed', destination: value.destination };
  }
  if (value.status === 'rejected' && failures.includes(value.reason as CultivationFailure)) {
    return { version: 1, type, requestId: value.requestId, status: 'rejected', reason: value.reason as CultivationFailure };
  }
}
