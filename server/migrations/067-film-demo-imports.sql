-- The example film being opened (server/film-demos.ts): its project id is chosen and kept before the editor gets the
-- zip, so a retry, a resume or a crash uses or removes that same folder. Gone once the project is registered.
CREATE TABLE film_demo_imports (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  demo_id text NOT NULL,
  project_id uuid NOT NULL,
  origin text NOT NULL,
  sha256 text NOT NULL,
  PRIMARY KEY (workspace_id, demo_id)
);
