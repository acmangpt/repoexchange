-- Queue a repository even if GitHub's API is temporarily unavailable.
-- The first-stage reviewer resolves its real GitHub ID before approval.
ALTER TABLE submissions ALTER COLUMN github_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS submissions_open_name_unique ON submissions (lower(full_name)) WHERE status IN ('pending','approved');
