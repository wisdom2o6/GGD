export const CHARACTER_PATH = '/api/characters';

export function isCharacterId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export interface CharacterClass {
  id: number;
  code: string;
  name: string;
  description: string | null;
  creationAvailable: boolean;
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
