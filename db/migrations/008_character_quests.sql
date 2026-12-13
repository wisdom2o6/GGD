CREATE TABLE character_quests (
  character_id UUID NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  quest_id VARCHAR(32) NOT NULL,
  objective_counts JSONB NOT NULL CHECK (jsonb_typeof(objective_counts) = 'array'),
  completion_event_id UUID NOT NULL UNIQUE CHECK (substring(completion_event_id::text, 15, 1) = '8'),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (character_id, quest_id)
);
