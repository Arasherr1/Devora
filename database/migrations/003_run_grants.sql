-- Rotate on each transition into running, including resume and restart.
ALTER TABLE workspaces ADD COLUMN run_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE INDEX workspaces_idle ON workspaces(runtime,last_active) WHERE state='running';
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX oauth_expiry ON oauth_states(expires_at);
