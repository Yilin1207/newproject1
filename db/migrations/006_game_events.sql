ALTER TABLE game_members ADD COLUMN movement_at timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE game_members ADD COLUMN movement_credit real NOT NULL DEFAULT 2;
CREATE TABLE game_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id uuid NOT NULL REFERENCES game_matches,
  player_id uuid REFERENCES players,
  event_type text NOT NULL,
  item text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_events_match ON game_events(match_id,id);
CREATE INDEX game_events_player ON game_events(player_id,event_type);
