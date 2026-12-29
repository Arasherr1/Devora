-- Installation-backed imports retain an identifier, never a repository credential.
ALTER TABLE workspaces ADD COLUMN repo_id text CHECK(repo_id ~ '^[1-9][0-9]{0,18}$');
ALTER TABLE workspaces ADD CONSTRAINT single_source CHECK(repo_id IS NULL OR repository IS NULL);
