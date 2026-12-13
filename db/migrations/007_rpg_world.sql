INSERT INTO maps (id, code, name, width, height, map_type) VALUES
  ('adb80080-d171-4387-a891-020000000002', 'JADE_FOREST', 'Bích Lâm', 2400, 2400, 'WORLD');

CREATE TABLE character_experience_rewards (
  event_id UUID PRIMARY KEY,
  character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  experience_awarded BIGINT NOT NULL CHECK (experience_awarded > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX character_experience_rewards_character_idx ON character_experience_rewards (character_id);
