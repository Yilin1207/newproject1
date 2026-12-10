CREATE TABLE coop_results (
  match_id uuid NOT NULL REFERENCES game_matches,
  player_id uuid NOT NULL REFERENCES players,
  score smallint NOT NULL CHECK(score BETWEEN 0 AND 3),
  personal_complete boolean NOT NULL,
  duration_seconds integer NOT NULL CHECK(duration_seconds>=0),
  experience integer NOT NULL,
  finished_at timestamptz NOT NULL,
  PRIMARY KEY(match_id,player_id)
);
CREATE INDEX coop_results_player ON coop_results(player_id,finished_at DESC);
CREATE INDEX coop_results_week ON coop_results(finished_at,player_id);
CREATE TABLE achievement_definitions (
  id text PRIMARY KEY, name text NOT NULL, metric text NOT NULL CHECK(metric IN ('games','wins','objectives')),
  threshold integer NOT NULL CHECK(threshold>0)
);
INSERT INTO achievement_definitions VALUES
  ('first','Первая совместная история','games',1),
  ('team','Командный игрок','games',20),
  ('rescue','Район спасён','wins',1),
  ('objective','Личная цель','objectives',1);
CREATE TABLE earned_achievements (
  player_id uuid REFERENCES players, achievement_id text REFERENCES achievement_definitions,
  unlocked_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(player_id,achievement_id)
);
CREATE VIEW coop_statistics AS SELECT player_id,
  count(*)::int games, count(*) FILTER(WHERE score=3)::int wins,
  count(*) FILTER(WHERE personal_complete)::int objectives,
  sum(score)::int score,max(score)::int highest,round(avg(score),2)::float average,
  sum(duration_seconds)::bigint seconds,sum(experience)::bigint experience
  FROM coop_results GROUP BY player_id;
