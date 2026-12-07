-- 1. Actual row counts for the core game entities.
SELECT (SELECT count(*) FROM players) AS players,
       (SELECT count(*) FROM solo_lobbies) AS solo_lobbies,
       (SELECT count(*) FROM game_matches) AS matches,
       (SELECT count(*) FROM game_members) AS memberships,
       (SELECT count(*) FROM game_results) AS team_results,
       (SELECT count(*) FROM player_results) AS personal_results;

-- 2. Current or last saved state, including unfinished games.
SELECT m.id AS match_id, m.mode, m.code, m.world->>'phase' AS phase,
       p.display_name, gm.character, gm.position, gm.carried,
       m.world->'delivered' AS delivered, m.world->>'bridge' AS bridge,
       m.world->>'power' AS power, m.last_seen, m.closed_at
FROM game_matches AS m
JOIN game_members AS gm ON gm.match_id = m.id
JOIN players AS p ON p.id = gm.player_id
ORDER BY m.created_at DESC, gm.joined_at
LIMIT 30;

-- 3. One row per player who finished a new match.
SELECT m.id AS match_id, m.mode, m.code, gm.name AS name_during_game,
       r.character, team.score AS team_score, r.title, r.personal_complete,
       r.supplies_count, r.bridge, r.power, r.duration_seconds, r.finished_at
FROM game_matches AS m
JOIN game_results AS team ON team.match_id = m.id
JOIN player_results AS r ON r.match_id = m.id
JOIN LATERAL (
  SELECT name FROM game_members
  WHERE match_id = m.id AND player_id = r.player_id
  ORDER BY joined_at DESC LIMIT 1
) AS gm ON true
ORDER BY r.finished_at DESC, r.player_id
LIMIT 30;
