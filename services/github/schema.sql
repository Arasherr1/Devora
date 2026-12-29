-- No credentials, webhook payloads, pull request bodies or source archives in PostgreSQL.
CREATE TABLE github_repository_grants (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 github_id bigint NOT NULL CHECK(github_id>0),
 login text NOT NULL,
 app_id bigint NOT NULL CHECK(app_id>0),
 installation_id bigint NOT NULL CHECK(installation_id>0),
 repo_id bigint NOT NULL CHECK(repo_id>0),
 full_name text NOT NULL,
 is_private boolean NOT NULL,
 default_branch text NOT NULL,
 can_push boolean NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(user_id,repo_id)
);
CREATE INDEX github_grant_installation ON github_repository_grants(installation_id);
CREATE INDEX github_grant_expiry ON github_repository_grants(expires_at);

CREATE TABLE github_webhooks (
 delivery uuid PRIMARY KEY,
 digest text NOT NULL UNIQUE,
 received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE github_publications (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 repo_id bigint NOT NULL CHECK(repo_id>0),
 fingerprint text NOT NULL,
 state text NOT NULL CHECK(state IN ('requested','confirmed','uncertain')),
 pull_number integer,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,repo_id,fingerprint)
);
CREATE INDEX github_publication_expiry ON github_publications(created_at);
