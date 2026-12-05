export const WORLD_SIZE = { width: 1280, height: 720 } as const;
export const PLAYER_RADIUS = 22;
export const PLAYER_GROUND_MAX_SPEED = 350;
export const SIMULATION_HZ = 60;
export const SNAPSHOT_HZ = 20;
export const INPUT_HZ = 30;
export const INPUT_TIMEOUT_MS = 500;
export const ACTION_BUFFER_SECONDS = 0.15;
export const MAX_PENDING_ACTIONS = 120;
export const MAX_PLAYERS = 64;
// Three swords per volley; an earlier volley may survive an owner's 0.6 s respawn.
export const MAX_ACTIVE_PROJECTILES = MAX_PLAYERS * 6;
export const DEFAULT_SERVER_PORT = 8080;
export type CombatMode = 'PVE' | 'PVP';
export const PVP_PARRY_STAGGER_SECONDS = 0.85;
