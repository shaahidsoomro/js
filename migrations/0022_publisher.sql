-- People of the publisher: they see numbers and the publisher's documents, never the names of authors and reviewers
ALTER TABLE users ADD COLUMN is_publisher INTEGER NOT NULL DEFAULT 0;

-- The publisher's papers. A renewed one points to the one before it
CREATE TABLE documents (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  issued_on TEXT NOT NULL DEFAULT '', expires_on TEXT NOT NULL DEFAULT '', remind_days INTEGER NOT NULL DEFAULT 60,
  admin_only INTEGER NOT NULL DEFAULT 0, replaces INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  r2_key TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL,
  -- How far the reminders have come: 1 early, 2 in the last week, 3 expired
  reminded INTEGER NOT NULL DEFAULT 0,
  backup_id TEXT NOT NULL DEFAULT '', backup_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX documents_replaces ON documents(replaces);

-- These two were answers for applications. They now belong to the publisher's details
INSERT OR IGNORE INTO settings (key, value) SELECT 'publisher_' || key, value FROM pack_facts WHERE key IN ('country', 'registration');
DELETE FROM pack_facts WHERE key IN ('country', 'registration');
