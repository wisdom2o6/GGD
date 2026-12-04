CREATE TABLE characters (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  class_id INTEGER NOT NULL REFERENCES character_classes(id) ON DELETE RESTRICT,
  realm_id INTEGER NOT NULL REFERENCES realms(id) ON DELETE RESTRICT,
  map_id UUID NOT NULL REFERENCES maps(id) ON DELETE RESTRICT,
  name VARCHAR(32) COLLATE "C" UNIQUE NOT NULL CHECK (name IS NFC NORMALIZED AND btrim(name) <> ''),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level > 0),
  experience BIGINT NOT NULL DEFAULT 0 CHECK (experience >= 0),
  realm_stage INTEGER NOT NULL DEFAULT 1 CHECK (realm_stage > 0),
  saved_x DOUBLE PRECISION NOT NULL CHECK (saved_x > '-Infinity'::float8 AND saved_x < 'Infinity'::float8),
  saved_y DOUBLE PRECISION NOT NULL CHECK (saved_y > '-Infinity'::float8 AND saved_y < 'Infinity'::float8),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX characters_account_id_idx ON characters (account_id);
