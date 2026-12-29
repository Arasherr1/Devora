-- Ephemeral review data. A successful approval retains one undo checkpoint.
CREATE TABLE IF NOT EXISTS intelligence_usage (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  requests integer NOT NULL CHECK (requests >= 0),
  units integer NOT NULL CHECK (units >= 0),
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS intelligence_tasks (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('auto','fast','pro','private','byok')),
  intent text NOT NULL CHECK (intent IN ('chat','agent')),
  model text NOT NULL,
  prompt text NOT NULL,
  file_path text,
  state text NOT NULL CHECK (state IN ('queued','planning','awaiting_approval','executing','verifying','completed','failed','cancelled','restored')),
  activity jsonb NOT NULL DEFAULT '[]',
  slot smallint CHECK (slot BETWEEN 1 AND 10),
  units integer NOT NULL CHECK (units >= 0),
  output text NOT NULL DEFAULT '',
  before_content text,
  after_content text,
  revision_before text,
  revision_after text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS intelligence_history ON intelligence_tasks (user_id, workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS intelligence_gc ON intelligence_tasks (created_at);
CREATE UNIQUE INDEX IF NOT EXISTS intelligence_slot ON intelligence_tasks (slot) WHERE slot IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS intelligence_active_user ON intelligence_tasks (user_id) WHERE slot IS NOT NULL;
