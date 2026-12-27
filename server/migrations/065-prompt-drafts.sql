-- The words a person typed into a prompt box and has not sent yet, per project and place (image tab or Create Video).
-- On the server because the desktop app may open on another port at its next start, where the browser's own storage
-- is empty. Signing out deletes them (server/prompt-drafts.ts).
CREATE TABLE prompt_drafts (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  project_id uuid NOT NULL,
  place text NOT NULL,
  prompt text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id, project_id, place),
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE
);
