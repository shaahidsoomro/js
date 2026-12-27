-- Production stages, Urdu content, plugins: DOI deposits and publication fees
PRAGMA defer_foreign_keys = on;
-- The rows go back in after the drop, so references from reviews are whole again when the migration ends
CREATE TABLE files_copy AS SELECT * FROM files;
DROP TABLE files;
CREATE TABLE files (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('manuscript', 'review', 'copyedit', 'galley', 'receipt')), round INTEGER NOT NULL DEFAULT 1,
  r2_key TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
INSERT INTO files (id, submission_id, kind, round, r2_key, name, mime, size, uploaded_by, created_at) SELECT id, submission_id, kind, round, r2_key, name, mime, size, uploaded_by, created_at FROM files_copy;
DROP TABLE files_copy;
CREATE INDEX files_submission ON files(submission_id, kind);

ALTER TABLE users ADD COLUMN is_copyeditor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE submissions ADD COLUMN stage TEXT NOT NULL DEFAULT '' CHECK (stage IN ('', 'copyediting', 'copyedit_author', 'typesetting', 'proof_author', 'ready'));
ALTER TABLE submissions ADD COLUMN staff_id INTEGER REFERENCES users(id);
ALTER TABLE submissions ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur'));
ALTER TABLE submissions ADD COLUMN title_alt TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN abstract_alt TEXT NOT NULL DEFAULT '';
CREATE INDEX submissions_staff ON submissions(staff_id) WHERE staff_id IS NOT NULL;
UPDATE submissions SET stage = 'copyediting' WHERE status = 'accepted';
UPDATE submissions SET stage = 'ready' WHERE status IN ('scheduled', 'published');
CREATE TABLE stage_notes (id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id), stage TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX stage_notes_submission ON stage_notes(submission_id);

ALTER TABLE pages ADD COLUMN title_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN body_ur TEXT NOT NULL DEFAULT '';

CREATE TABLE doi_deposits (
  submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'registered', 'failed')),
  queued_at TEXT NOT NULL, next_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, registered_at TEXT, message TEXT NOT NULL DEFAULT ''
);
CREATE INDEX doi_deposits_due ON doi_deposits(status, next_at);
CREATE TABLE payments (
  submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  amount TEXT NOT NULL, currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('due', 'sent', 'waiver_requested', 'paid', 'waived')),
  reference TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', file_id INTEGER REFERENCES files(id),
  decided_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
