ALTER TABLE game_matches ADD COLUMN manual_start boolean NOT NULL DEFAULT false;
ALTER TABLE game_members ADD COLUMN ready boolean NOT NULL DEFAULT true;
CREATE TABLE room_invites (
  match_id uuid REFERENCES game_matches, sender_id uuid REFERENCES accounts ON DELETE CASCADE,
  recipient_id uuid REFERENCES accounts ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(match_id,recipient_id)
);
CREATE INDEX room_invites_recipient ON room_invites(recipient_id,created_at DESC);
