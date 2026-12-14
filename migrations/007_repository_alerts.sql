CREATE TABLE IF NOT EXISTS repository_alert_subscriptions (
  user_id TEXT NOT NULL,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  release_since TIMESTAMPTZ,
  star_target INTEGER CHECK (star_target > 0),
  unsubscribe_token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  PRIMARY KEY (user_id, repository_id),
  CHECK (release_since IS NOT NULL OR star_target IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS repository_alert_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('release', 'milestone')),
  event_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  event_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempted_at TIMESTAMPTZ,
  retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at TIMESTAMPTZ,
  UNIQUE (subscription, kind, event_key)
);
CREATE INDEX IF NOT EXISTS repository_alert_outbox_pending
  ON repository_alert_outbox (retry_at, created_at) WHERE accepted_at IS NULL;
CREATE TABLE IF NOT EXISTS repository_alert_provider (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  encrypted_key TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS repository_alert_job_tokens (
  token_hash BYTEA PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
