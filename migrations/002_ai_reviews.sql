CREATE TABLE IF NOT EXISTS ai_reviews (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, submission_id BIGINT NOT NULL REFERENCES submissions(id), commit_sha TEXT NOT NULL, model TEXT NOT NULL, report JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), requested_by TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ai_reviews_submission_created ON ai_reviews(submission_id,created_at DESC);
