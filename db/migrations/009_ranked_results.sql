ALTER TABLE coop_results RENAME TO ranked_results;
ALTER TABLE ranked_results ADD COLUMN mode text NOT NULL DEFAULT 'coop' CHECK(mode IN ('coop','solo'));
DROP VIEW coop_statistics;
CREATE VIEW player_statistics AS SELECT player_id,
  count(*)::int games,count(*) FILTER(WHERE mode='coop')::int cooperative,
  count(*) FILTER(WHERE score=3)::int wins,count(*) FILTER(WHERE personal_complete)::int objectives,
  sum(score)::int score,max(score)::int highest,round(avg(score),2)::float average,
  sum(duration_seconds)::bigint seconds,sum(experience)::bigint experience
  FROM ranked_results GROUP BY player_id;
ALTER TABLE achievement_definitions DROP CONSTRAINT achievement_definitions_metric_check;
ALTER TABLE achievement_definitions ADD CHECK(metric IN ('games','wins','objectives','cooperative','repair','delivery'));
UPDATE achievement_definitions SET metric='cooperative' WHERE id IN ('first','team');
INSERT INTO achievement_definitions VALUES ('engineer','Инженер','repair',15),('logistician','Снабженец','delivery',50);
