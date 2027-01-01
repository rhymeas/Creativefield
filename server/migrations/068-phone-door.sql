-- Use on my phone (server/phone-door.ts,): whether this computer's door is on, and the phones paired with it.
-- One row means the door is on. Turning it off deletes the row, and every paired phone with it.
CREATE TABLE phone_door (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  only_one boolean NOT NULL DEFAULT true UNIQUE CHECK (only_one),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- A paired phone. Its cookie is stored hashed only, and it can never be more than a viewer.
CREATE TABLE phone_devices (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES phone_door(workspace_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'viewer' CHECK (role = 'viewer'),
  token_hash text NOT NULL UNIQUE,
  address text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now()
);
