CREATE TABLE IF NOT EXISTS repository_details (
  repository_id BIGINT PRIMARY KEY REFERENCES repositories(id),
  github_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  readme_markdown TEXT,
  readme_truncated BOOLEAN NOT NULL DEFAULT false,
  latest_release JSONB,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
