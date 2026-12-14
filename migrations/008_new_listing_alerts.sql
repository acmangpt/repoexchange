-- Existing listings retain NULL. Only new insertions receive a listing time.
ALTER TABLE repositories ADD COLUMN IF NOT EXISTS listed_at TIMESTAMPTZ;
ALTER TABLE repositories ALTER COLUMN listed_at SET DEFAULT clock_timestamp();
CREATE INDEX IF NOT EXISTS repositories_listed_at_idx ON repositories (listed_at)
  WHERE listed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS repository_listing_alert_subscriptions (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  unsubscribe_token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  listed_through TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE repository_alert_outbox
  DROP CONSTRAINT repository_alert_outbox_kind_check,
  ADD CONSTRAINT repository_alert_outbox_kind_check CHECK (kind IN ('release', 'milestone', 'new_listings'));
