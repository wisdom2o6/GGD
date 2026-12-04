CREATE TABLE character_classes (
  id INTEGER PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(64) NOT NULL,
  description TEXT
);

CREATE TABLE realms (
  id INTEGER PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(64) NOT NULL,
  rank_order INTEGER UNIQUE NOT NULL CHECK (rank_order > 0),
  max_stage INTEGER NOT NULL CHECK (max_stage > 0)
);

CREATE TABLE maps (
  id UUID PRIMARY KEY,
  code VARCHAR(32) UNIQUE,
  name VARCHAR(100) NOT NULL,
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  map_type VARCHAR(24) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);
