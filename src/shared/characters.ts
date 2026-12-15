export const CHARACTER_PATH = '/api/characters';
export const CHARACTER_QUOTA_HEADER = 'Character-Quota';

export function checkCharacterName(value: string) {
  const name = value.normalize('NFC').trim().replace(/ +/g, ' ');
  const length = [...name].length;
  const valid = length >= 3 && length <= 32 &&
    /^\p{L}[\p{L}\p{M}\p{Nd}]*(?:[ '-][\p{L}\p{Nd}][\p{L}\p{M}\p{Nd}]*)*$/u.test(name);
  return { name, length, valid };
}

export function isCharacterId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export interface CharacterClass {
  id: number;
  code: string;
  name: string;
  description: string | null;
  creationAvailable: boolean;
  base?: { hp: number; mp: number; attack: number; defense: number; speed: number };
}

export interface CharacterRealm {
  id: number;
  code: string;
  name: string;
  rank: number;
  maxStage: number;
}

export interface CharacterSummary {
  id: string;
  name: string;
  classId: number;
  realmId: number;
  realmStage: number;
  level: number;
  experience: string;
}

export interface CharacterDetails extends CharacterSummary {
  stats: {
    baseHp: number;
    baseMp: number;
    baseAttack: number;
    baseDefense: number;
    criticalRate: string;
    criticalDamage: string;
    moveSpeed: number;
  };
}

export interface CharacterRoster {
  characters: CharacterSummary[];
  quota?: number;
}
