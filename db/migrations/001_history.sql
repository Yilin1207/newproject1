-- Adopt the history tables from the first Neon integration without replacing existing records.
CREATE TABLE IF NOT EXISTS game_results (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  mode text NOT NULL CHECK (mode IN ('solo', 'coop')),
  label text NOT NULL,
  names text[] NOT NULL,
  score smallint NOT NULL,
  seconds integer NOT NULL
);
CREATE INDEX IF NOT EXISTS game_results_at ON game_results (at DESC);

CREATE TABLE IF NOT EXISTS admin_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  text text NOT NULL,
  code text
);
CREATE INDEX IF NOT EXISTS admin_log_at ON admin_log (at DESC);

CREATE TABLE IF NOT EXISTS server_stats (
  key text PRIMARY KEY,
  value bigint NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
