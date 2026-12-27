-- Whose Comfy key a queued paid run was accepted on: a user id, or 'server' for the server's own key.
-- Never the key or anything made from it. NULL (rows from before) keeps the workspace's current key.
ALTER TABLE runs ADD COLUMN IF NOT EXISTS cloud_key_owner text;
ALTER TABLE storyboard_renders ADD COLUMN IF NOT EXISTS cloud_key_owner text;
