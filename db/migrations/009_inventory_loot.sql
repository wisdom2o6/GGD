CREATE TABLE item_definitions (
  code VARCHAR(32) PRIMARY KEY,
  max_stack INTEGER NOT NULL CHECK (max_stack BETWEEN 1 AND 999),
  equipment_slot VARCHAR(16) CHECK (equipment_slot IN ('WEAPON', 'ARMOR', 'ACCESSORY')),
  UNIQUE (code, max_stack),
  UNIQUE (code, equipment_slot)
);
INSERT INTO item_definitions (code, max_stack, equipment_slot) VALUES
  ('LINH_THAO', 99, NULL), ('LINH_THU_HACH', 99, NULL), ('HOI_SINH_DAN', 20, NULL), ('HOI_LINH_DAN', 20, NULL),
  ('THANH_PHONG_KIEM', 1, 'WEAPON'), ('THANH_MOC_Y', 1, 'ARMOR'), ('TU_LINH_NGOC', 1, 'ACCESSORY');

CREATE TABLE inventory_items (
  id UUID PRIMARY KEY,
  character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_code VARCHAR(32) NOT NULL,
  max_stack INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND max_stack),
  inventory_slot INTEGER CHECK (inventory_slot BETWEEN 0 AND 29),
  equipped_slot VARCHAR(16),
  CHECK ((inventory_slot IS NULL) <> (equipped_slot IS NULL)),
  CHECK (equipped_slot IS NULL OR quantity = 1),
  FOREIGN KEY (item_code, max_stack) REFERENCES item_definitions(code, max_stack),
  FOREIGN KEY (item_code, equipped_slot) REFERENCES item_definitions(code, equipment_slot),
  UNIQUE (character_id, inventory_slot) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (character_id, equipped_slot) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE character_wallets (
  character_id UUID PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  linh_thach BIGINT NOT NULL DEFAULT 0 CHECK (linh_thach >= 0),
  starter_claimed BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE character_loot_drops (
  id UUID PRIMARY KEY,
  source_event_id UUID NOT NULL REFERENCES character_experience_rewards(event_id) ON DELETE CASCADE,
  character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  map_id UUID NOT NULL REFERENCES maps(id) ON DELETE RESTRICT,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 3),
  item_code VARCHAR(32) REFERENCES item_definitions(code),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  x DOUBLE PRECISION NOT NULL CHECK (x BETWEEN 0 AND 2400),
  y DOUBLE PRECISION NOT NULL CHECK (y BETWEEN 0 AND 2400),
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  UNIQUE (source_event_id, ordinal)
);
CREATE INDEX character_loot_owner_live_idx ON character_loot_drops (character_id, expires_at) WHERE claimed_at IS NULL;

CREATE TABLE character_inventory_operations (
  character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) BETWEEN 1 AND 160),
  effect VARCHAR(2) CHECK (effect IN ('HP', 'MP')),
  PRIMARY KEY (character_id, request_id)
);
