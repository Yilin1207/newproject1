ALTER TABLE players ALTER COLUMN guest_token_hash DROP NOT NULL;
CREATE TABLE accounts (
  player_id uuid PRIMARY KEY REFERENCES players ON DELETE CASCADE,
  username text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX accounts_username ON accounts(lower(username));
CREATE UNIQUE INDEX accounts_email ON accounts(lower(email));
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  player_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiration ON sessions(expires_at);
CREATE INDEX sessions_player ON sessions(player_id);
CREATE TABLE auth_attempts (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_attempts_expiration ON auth_attempts(expires_at);
CREATE TABLE friendships (
  id uuid PRIMARY KEY,
  requester_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  receiver_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  accepted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK(requester_id <> receiver_id)
);
CREATE UNIQUE INDEX friendships_pair ON friendships(least(requester_id,receiver_id),greatest(requester_id,receiver_id));
CREATE INDEX friendships_receiver ON friendships(receiver_id);
CREATE INDEX friendships_requester ON friendships(requester_id);
CREATE TABLE coop_actions (
  member_id uuid NOT NULL REFERENCES game_members ON DELETE CASCADE,
  action_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(member_id,action_id)
);
