ALTER TABLE game_matches ADD COLUMN authoritative_solo boolean NOT NULL DEFAULT false;
ALTER TABLE game_matches ADD COLUMN solo_running boolean NOT NULL DEFAULT false;
