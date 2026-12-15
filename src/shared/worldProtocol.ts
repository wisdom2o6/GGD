import type { RegionCode } from './worldMap.ts';

export type TravelFailure = 'DENIED' | 'POSITION_OR_COMBAT' | 'BUSY' | 'LOCKED' | 'UNAVAILABLE';
export type WorldControl =
  | { version: 1; type: 'map_transition'; map: RegionCode; generation: number; afterTick: number }
  | { version: 1; type: 'map_ready'; generation: number }
  | { version: 1; type: 'travel_rejected'; reason: TravelFailure };

export const WORLD_SCOPED_MESSAGES = new Set([
  'input', 'quest_action', 'inventory_action', 'shop_open', 'shop_close', 'shop_buy', 'shop_status',
  'cultivation_open', 'cultivation_close', 'cultivation_advance', 'cultivation_status',
]);
