CREATE TABLE players (
    id uuid PRIMARY KEY,
    guest_token_hash text UNIQUE NOT NULL,
    display_name text NOT NULL DEFAULT 'Сосед' CHECK (length(display_name) BETWEEN 2 AND 24),
    character text NOT NULL DEFAULT 'mira' CHECK (character IN ('mira', 'ren', 'sasha', 'tim')),
    notifications boolean NOT NULL DEFAULT true,
    reduced_motion boolean NOT NULL DEFAULT false,
    volume double precision NOT NULL DEFAULT 0.25 CHECK (volume BETWEEN 0 AND 1),
    sensitivity double precision NOT NULL DEFAULT 1 CHECK (sensitivity BETWEEN 0.4 AND 2),
    quality text NOT NULL DEFAULT 'high' CHECK (quality IN ('high', 'low')),
    legacy_profile_imported boolean NOT NULL DEFAULT false,
    legacy_settings_imported boolean NOT NULL DEFAULT false,
    profile_edited boolean NOT NULL DEFAULT false,
    settings_edited boolean NOT NULL DEFAULT false,
    lobby_edited boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE solo_lobbies (
    player_id uuid PRIMARY KEY REFERENCES players ON DELETE CASCADE,
    code varchar(6) NOT NULL CHECK (code ~ '^[A-Z0-9]{6}$'),
    match_id uuid,
    phase text NOT NULL DEFAULT 'lobby' CHECK (phase IN ('lobby', 'preparing', 'finished')),
    ready boolean NOT NULL DEFAULT false,
    supplies boolean NOT NULL DEFAULT false,
    bridge boolean NOT NULL DEFAULT false,
    power text CHECK (power IN ('shelter', 'shop'))
);

CREATE TABLE player_results (
    player_id uuid NOT NULL REFERENCES players ON DELETE CASCADE,
    result_key text NOT NULL,
    mode text NOT NULL CHECK (mode IN ('solo', 'coop')),
    finished_at timestamptz NOT NULL,
    title text NOT NULL,
    score smallint NOT NULL CHECK (score BETWEEN 0 AND 3),
    power text CHECK (power IN ('shelter', 'shop')),
    character text CHECK (character IN ('mira', 'ren', 'sasha', 'tim')),
    duration_seconds integer CHECK (duration_seconds >= 0),
    supplies_count smallint CHECK (supplies_count BETWEEN 0 AND 3),
    bridge boolean,
    personal_complete boolean,
    hidden boolean NOT NULL DEFAULT false,
    PRIMARY KEY (player_id, result_key)
);
CREATE INDEX player_results_history ON player_results(player_id, finished_at DESC) WHERE NOT hidden;
