-- Simple mode chat: a thread is a thin record over existing runs; there is no messages table.
-- The prompt, references and result of each chat turn are the run's invocation, run_inputs and outputs.
-- Like runs and projects, the schema has no cascades from users: guest cleanup deletes by workspace_id.
CREATE TABLE threads (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE(workspace_id,id),
  FOREIGN KEY(workspace_id,project_id) REFERENCES projects(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX threads_project_updated ON threads(project_id,updated_at DESC);
CREATE INDEX threads_workspace_updated ON threads(workspace_id,updated_at DESC);
ALTER TABLE runs ADD COLUMN thread_id uuid REFERENCES threads(id) ON DELETE SET NULL;
CREATE INDEX runs_thread_created ON runs(thread_id,created_at) WHERE thread_id IS NOT NULL;
ALTER TABLE users ADD COLUMN workspace_mode text NOT NULL DEFAULT 'studio' CHECK(workspace_mode IN ('studio','simple'));
