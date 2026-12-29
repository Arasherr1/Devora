CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 80),
 role text NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user')),
 theme text NOT NULL DEFAULT 'dark' CHECK(theme IN ('light','dark')),
 suspended boolean NOT NULL DEFAULT false,
 active_limit int NOT NULL DEFAULT 2 CHECK(active_limit BETWEEN 0 AND 12),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE identities (
 provider text NOT NULL, subject text NOT NULL, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 PRIMARY KEY(provider,subject), UNIQUE(provider,user_id)
);
CREATE TABLE sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 digest text UNIQUE NOT NULL, device text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_owner ON sessions(user_id,expires_at);
CREATE TABLE oauth_states (digest text PRIMARY KEY, verifier text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
CREATE TABLE memberships (organization_id uuid REFERENCES organizations ON DELETE CASCADE, user_id uuid REFERENCES users ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('owner','member','viewer')), PRIMARY KEY(organization_id,user_id));
CREATE TABLE audit (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor uuid REFERENCES users ON DELETE SET NULL,
 action text NOT NULL, target uuid, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_owner ON audit(actor,created_at);
CREATE TABLE settings (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), draining boolean NOT NULL DEFAULT false);
INSERT INTO settings DEFAULT VALUES;
CREATE TABLE profiles (
 id text PRIMARY KEY, cores int NOT NULL CHECK (cores>0), memory_mb int NOT NULL CHECK(memory_mb>0), disk_mb int NOT NULL CHECK(disk_mb>0)
);
INSERT INTO profiles VALUES ('small',1,2048,5120),('standard',2,4096,10240),('large',4,8192,20480);
CREATE TABLE workspaces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users ON DELETE RESTRICT,
 name text NOT NULL, profile text NOT NULL REFERENCES profiles, runtime text NOT NULL CHECK(runtime IN ('storage','docker')),
 template text NOT NULL, repository text, branch text, request_key text, error text,
 state text NOT NULL CHECK(state IN ('queued','provisioning','running','stopping','stopped','suspending','suspended','failed','deleting')),
 reserved boolean NOT NULL DEFAULT false, initialized boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 last_active timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id,request_key)
);
CREATE INDEX workspaces_owner ON workspaces(user_id,updated_at DESC);
CREATE INDEX workspaces_queue ON workspaces(state,updated_at);
CREATE TABLE workspace_events (
 sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE, state text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_owner ON workspace_events(workspace_id,sequence);
CREATE FUNCTION devora_emit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR NEW.state IS DISTINCT FROM OLD.state THEN
   INSERT INTO workspace_events(workspace_id,state) VALUES (NEW.id,NEW.state);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER event AFTER INSERT OR UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION devora_emit();
CREATE TABLE files (
 workspace_id uuid REFERENCES workspaces ON DELETE CASCADE, path text NOT NULL,
 revision uuid NOT NULL DEFAULT gen_random_uuid(), content text, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workspace_id,path), CHECK(octet_length(content)<=1048576)
);
