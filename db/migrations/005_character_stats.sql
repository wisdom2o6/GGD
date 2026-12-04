CREATE TABLE character_stats (
  character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE RESTRICT,
  base_hp INTEGER NOT NULL CHECK (base_hp > 0),
  base_mp INTEGER NOT NULL CHECK (base_mp >= 0),
  base_attack INTEGER NOT NULL CHECK (base_attack >= 0),
  base_defense INTEGER NOT NULL CHECK (base_defense >= 0),
  critical_rate NUMERIC(5,4) NOT NULL DEFAULT 0 CHECK (critical_rate BETWEEN 0 AND 1),
  critical_damage NUMERIC(6,3) NOT NULL DEFAULT 1.5 CHECK (critical_damage >= 1 AND critical_damage <= 999.999),
  move_speed DOUBLE PRECISION NOT NULL CHECK (move_speed > 0 AND move_speed < 'Infinity'::float8)
);
