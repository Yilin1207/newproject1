LOCK TABLE coop_actions IN ACCESS EXCLUSIVE MODE;
LOCK TABLE room_invites IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE game_events
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN member_id uuid REFERENCES game_members(id),
  ADD COLUMN action_id uuid,
  ADD UNIQUE (member_id, action_id),
  ALTER COLUMN created_at SET DEFAULT clock_timestamp();

INSERT INTO game_events(match_id,player_id,event_type,member_id,action_id,created_at)
SELECT m.match_id,m.player_id,'command',a.member_id,a.action_id,a.created_at
FROM coop_actions a JOIN game_members m ON m.id=a.member_id;
DROP TABLE coop_actions;

-- Older running server processes can still submit and deduplicate receipts.
CREATE VIEW coop_actions AS SELECT member_id,action_id,created_at
FROM game_events WHERE action_id IS NOT NULL;
CREATE FUNCTION forward_action_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE participant game_members;
BEGIN
  SELECT * INTO STRICT participant FROM game_members WHERE id=NEW.member_id;
  INSERT INTO game_events(match_id,player_id,event_type,member_id,action_id,created_at)
  VALUES(participant.match_id,participant.player_id,'command',NEW.member_id,NEW.action_id,
         coalesce(NEW.created_at,clock_timestamp())) ON CONFLICT(member_id,action_id) DO NOTHING;
  IF FOUND THEN RETURN NEW; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER forward_receipt INSTEAD OF INSERT ON coop_actions
FOR EACH ROW EXECUTE FUNCTION forward_action_receipt();

CREATE FUNCTION record_match_changes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  elapsed jsonb := NEW.world->'elapsed';
  state_keys text[] := ARRAY['items','delivered','bridge','power','lastMessage'];
  change jsonb;
  storm_source text := nullif(current_setting('game.storm_source',true),'');
  storm_at timestamptz := clock_timestamp();
BEGIN
  IF OLD.started <> NEW.started THEN
    INSERT INTO game_events(match_id,event_type) VALUES(NEW.id,CASE WHEN NEW.started THEN 'started' ELSE 'waiting' END);
  END IF;
  IF OLD.world->>'phase'='preparing' AND NEW.world->>'phase' IN ('storm','finished') THEN
    IF storm_source IS NULL AND (NEW.mode='coop' OR NEW.authoritative_solo)
       AND (NEW.world->>'stormElapsed')::numeric > 0 THEN
      storm_source := 'timer';
      IF NEW.mode='coop' THEN
        storm_at := OLD.last_tick + ((elapsed::text)::double precision - (OLD.world->>'elapsed')::double precision) * interval '1 second';
      ELSE
        storm_at := NEW.last_tick - (NEW.world->>'stormElapsed')::double precision * interval '1 second';
      END IF;
    END IF;
    INSERT INTO game_events(match_id,event_type,player_id,details,created_at)
    VALUES(NEW.id,'storm_started',nullif(current_setting('game.storm_player',true),'')::uuid,
      jsonb_build_object('game_seconds',elapsed,'source',coalesce(storm_source,'world_update')),storm_at);
  END IF;
  SELECT jsonb_object_agg(k,NEW.world->k) INTO change FROM unnest(state_keys) k
  WHERE OLD.world->k IS DISTINCT FROM NEW.world->k;
  IF change IS NOT NULL THEN
    INSERT INTO game_events(match_id,event_type,details) VALUES(NEW.id,'world_changed',
      change || jsonb_build_object('game_seconds',elapsed,'storm_seconds',NEW.world->'stormElapsed'));
  END IF;
  IF OLD.solo_running <> NEW.solo_running THEN
    INSERT INTO game_events(match_id,event_type) VALUES(NEW.id,CASE WHEN NEW.solo_running THEN 'resumed' ELSE 'paused' END);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER match_changes AFTER UPDATE ON game_matches FOR EACH ROW
WHEN (OLD.world IS DISTINCT FROM NEW.world OR OLD.started <> NEW.started OR OLD.solo_running <> NEW.solo_running)
EXECUTE FUNCTION record_match_changes();

CREATE FUNCTION record_member_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.position IS DISTINCT FROM NEW.position THEN
    INSERT INTO game_events(match_id,player_id,member_id,event_type,details)
    VALUES(NEW.match_id,NEW.player_id,NEW.id,'moved',jsonb_build_object('from',OLD.position,'to',NEW.position));
  END IF;
  IF OLD.ready <> NEW.ready THEN
    INSERT INTO game_events(match_id,player_id,member_id,event_type,details)
    VALUES(NEW.match_id,NEW.player_id,NEW.id,'ready_changed',jsonb_build_object('ready',NEW.ready));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER member_changes AFTER UPDATE OF position,ready ON game_members FOR EACH ROW
WHEN (OLD.position IS DISTINCT FROM NEW.position OR OLD.ready <> NEW.ready)
EXECUTE FUNCTION record_member_changes();

INSERT INTO game_events(match_id,player_id,event_type,created_at,details)
SELECT match_id,sender_id,'invited',created_at,jsonb_build_object('recipient_id',recipient_id) FROM room_invites;
CREATE FUNCTION record_invite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO game_events(match_id,player_id,event_type,created_at,details)
  VALUES(NEW.match_id,NEW.sender_id,'invited',NEW.created_at,jsonb_build_object('recipient_id',NEW.recipient_id));
  RETURN NULL;
END $$;
CREATE TRIGGER invite_sent AFTER INSERT OR UPDATE ON room_invites FOR EACH ROW EXECUTE FUNCTION record_invite();

CREATE VIEW game_timeline AS
SELECT g.id AS match_id,g.code,g.mode,t.at,t.event_type,t.player_id,m.name AS player_name,t.details,t.event_id
FROM game_matches g
LEFT JOIN LATERAL (SELECT player_id FROM game_members WHERE match_id=g.id ORDER BY joined_at,id LIMIT 1) host ON true
CROSS JOIN LATERAL (
  SELECT g.created_at AS at,'created'::text AS event_type,host.player_id,
    jsonb_build_object('manual_start',g.manual_start,'authoritative_solo',g.authoritative_solo) AS details,NULL::bigint AS event_id
  UNION ALL SELECT g.created_at,'started',host.player_id,'{}',NULL WHERE g.mode='solo'
  UNION ALL SELECT p.joined_at,'joined',p.player_id,jsonb_build_object('character',p.character),NULL FROM game_members p WHERE p.match_id=g.id
  UNION ALL SELECT p.left_at,'left',p.player_id,jsonb_build_object('reason',p.leave_reason),NULL FROM game_members p WHERE p.match_id=g.id AND p.left_at IS NOT NULL
  UNION ALL SELECT e.created_at,e.event_type,e.player_id,e.details || jsonb_strip_nulls(jsonb_build_object('item',e.item,'action_id',e.action_id)),e.id FROM game_events e WHERE e.match_id=g.id
  UNION ALL SELECT r.at,'finished',NULL,jsonb_build_object('score',r.score,'seconds',r.seconds),NULL FROM game_results r WHERE r.match_id=g.id
  UNION ALL SELECT g.closed_at,'closed',NULL,jsonb_build_object('reason',g.close_reason),NULL WHERE g.closed_at IS NOT NULL
) t
LEFT JOIN LATERAL (SELECT name FROM game_members WHERE match_id=g.id AND player_id=t.player_id
  ORDER BY (joined_at<=t.at) DESC,CASE WHEN joined_at<=t.at THEN joined_at END DESC,joined_at,id LIMIT 1) m ON true;
