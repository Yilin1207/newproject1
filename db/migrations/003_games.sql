CREATE TABLE game_matches (
    id uuid PRIMARY KEY,
    mode text NOT NULL CHECK (mode IN ('coop', 'solo')),
    code text,
    world jsonb NOT NULL,
    started boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_seen timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_tick timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz,
    closed_at timestamptz,
    close_reason text,
    notice text,
    revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
    CHECK ((mode = 'coop') = (code IS NOT NULL)),
    CHECK ((closed_at IS NULL) = (close_reason IS NULL))
);
CREATE UNIQUE INDEX game_matches_open_code ON game_matches (code) WHERE closed_at IS NULL;
CREATE INDEX game_matches_live ON game_matches (mode, last_seen) WHERE closed_at IS NULL;

CREATE TABLE game_members (
    id uuid PRIMARY KEY,
    match_id uuid NOT NULL REFERENCES game_matches (id),
    player_id uuid NOT NULL REFERENCES players (id),
    token uuid NOT NULL UNIQUE,
    name text NOT NULL,
    character text NOT NULL CHECK (character IN ('mira','sasha','ren','tim')),
    position jsonb NOT NULL,
    carried text,
    joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    left_at timestamptz,
    leave_reason text,
    CHECK ((left_at IS NULL) = (leave_reason IS NULL))
);
CREATE INDEX game_members_match ON game_members (match_id, joined_at);
CREATE INDEX game_members_player ON game_members (player_id, joined_at DESC);
CREATE UNIQUE INDEX game_members_active_player ON game_members (match_id, player_id) WHERE left_at IS NULL;

ALTER TABLE game_results ADD COLUMN match_id uuid UNIQUE REFERENCES game_matches (id);
ALTER TABLE player_results ADD COLUMN match_id uuid REFERENCES game_matches (id);
CREATE INDEX player_results_match ON player_results (match_id) WHERE match_id IS NOT NULL;

CREATE TABLE game_service (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    maintenance text,
    since timestamptz NOT NULL DEFAULT now()
);
INSERT INTO game_service DEFAULT VALUES;

CREATE TABLE game_online_samples (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    players integer NOT NULL,
    rooms integer NOT NULL,
    solos integer NOT NULL
);
