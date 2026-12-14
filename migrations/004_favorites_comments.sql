CREATE TABLE IF NOT EXISTS user_favorites (
  user_id TEXT NOT NULL,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, repository_id)
);
CREATE TABLE IF NOT EXISTS repository_comments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS repository_comments_repo_time ON repository_comments (repository_id, created_at DESC);
CREATE INDEX IF NOT EXISTS repository_comments_user_time ON repository_comments (user_id, created_at DESC);
