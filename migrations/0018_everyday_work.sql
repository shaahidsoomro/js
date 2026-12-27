-- Simple mode shows the everyday screens only. Whoever already administers the journal keeps every screen
ALTER TABLE users ADD COLUMN advanced INTEGER NOT NULL DEFAULT 0;
UPDATE users SET advanced = 1 WHERE is_admin = 1;

-- How an editor or copyeditor gets news: '' at once, 'daily' or 'weekly' in one email
ALTER TABLE users ADD COLUMN digest TEXT NOT NULL DEFAULT '' CHECK (digest IN ('', 'daily', 'weekly'));
ALTER TABLE users ADD COLUMN digest_at TEXT NOT NULL DEFAULT '';
ALTER TABLE outbox ADD COLUMN digest TEXT NOT NULL DEFAULT '';

-- The change that a waiting message belongs to. Undoing the change also removes the message
ALTER TABLE outbox ADD COLUMN undo TEXT NOT NULL DEFAULT '';
CREATE INDEX outbox_undo ON outbox(undo) WHERE undo <> '';
CREATE TABLE undo (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, submission_id INTEGER REFERENCES submissions(id) ON DELETE CASCADE,
  label TEXT NOT NULL, steps TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX undo_user ON undo(user_id, created_at);

-- Deleted things, whole, until someone restores them or 30 days have passed
CREATE TABLE trash (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, item INTEGER NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id), deleted_at TEXT NOT NULL
);

-- Where someone stopped in the steps for publishing an issue
ALTER TABLE issues ADD COLUMN step INTEGER NOT NULL DEFAULT 0;
