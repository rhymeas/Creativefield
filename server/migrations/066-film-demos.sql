-- The example film projects a workspace has opened (server/film-demos.ts): which project each one became.
-- Deleting the project drops the link, and the demo is offered again.
CREATE TABLE film_demos (
  workspace_id uuid NOT NULL,
  demo_id text NOT NULL,
  project_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, demo_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE
);
