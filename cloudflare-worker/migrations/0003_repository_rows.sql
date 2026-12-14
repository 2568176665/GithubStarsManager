-- Repositories move out of the single sync_state JSON blob and into one row per
-- repository: D1 caps a single string/row at 2 MB, so a large starred library
-- could not be written at all. Existing rows are backfilled from the old blob.

CREATE TABLE IF NOT EXISTS repositories (
  id INTEGER PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO repositories (id, payload, updated_at)
SELECT
  json_extract(j.value, '$.id'),
  json(j.value),
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM sync_state AS s, json_each(s.value) AS j
WHERE s.key = 'repositories'
  AND json_extract(j.value, '$.id') IS NOT NULL;

DELETE FROM sync_state WHERE key = 'repositories';

-- Search projection keeps a digest of the indexed fields so a refresh only
-- rewrites the documents whose payload actually changed.
ALTER TABLE repository_search_documents ADD COLUMN source_hash TEXT NOT NULL DEFAULT '';
