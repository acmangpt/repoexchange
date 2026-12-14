CREATE TABLE IF NOT EXISTS workspace_collections (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  UNIQUE (user_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_collections_unique_name
  ON workspace_collections (user_id, lower(name));

CREATE TABLE IF NOT EXISTS workspace_collection_repositories (
  user_id TEXT NOT NULL,
  collection_id INTEGER NOT NULL,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, collection_id, repository_id),
  FOREIGN KEY (user_id, collection_id) REFERENCES workspace_collections(user_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS workspace_repository_details (
  user_id TEXT NOT NULL,
  repository_id BIGINT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  status TEXT NOT NULL DEFAULT '' CHECK (status IN ('', 'to_try', 'testing', 'using')),
  PRIMARY KEY (user_id, repository_id)
);
