-- What an editor's browser found in a manuscript. See lib/scan.ts
CREATE TABLE scans (
  submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL, result TEXT NOT NULL, checked_at TEXT NOT NULL
);
-- Samples of the text and one number for each picture, to compare manuscripts without keeping their text
CREATE TABLE prints (
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image')), hash INTEGER NOT NULL,
  submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  PRIMARY KEY (kind, hash, submission_id)
) WITHOUT ROWID;
CREATE INDEX prints_submission ON prints (submission_id);

-- How the office made sure that a reviewer is who they say they are
ALTER TABLE users ADD COLUMN identity_how TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN identity_note TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN identity_at TEXT;

CREATE TABLE cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, concern TEXT NOT NULL, source TEXT NOT NULL,
  submission_id INTEGER REFERENCES submissions(id) ON DELETE SET NULL,
  -- Restricted: only administrators and the owner see it. About: someone of the office who must not see it
  restricted INTEGER NOT NULL DEFAULT 0, about_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')), outcome TEXT NOT NULL DEFAULT '',
  next_on TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, closed_at TEXT
);
CREATE INDEX cases_submission ON cases (submission_id);
-- The timeline. The site only ever adds to it
CREATE TABLE case_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, by_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('note', 'step', 'letter', 'file', 'change')), step INTEGER, body TEXT NOT NULL DEFAULT '', recipient TEXT NOT NULL DEFAULT '',
  r2_key TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, digest TEXT NOT NULL DEFAULT '',
  backup_id TEXT NOT NULL DEFAULT '', backup_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX case_entries_case ON case_entries (case_id);
-- Reports that readers can see, as they were when they were published
CREATE TABLE integrity_reports (year INTEGER PRIMARY KEY, data TEXT NOT NULL, published_at TEXT NOT NULL);

UPDATE pages SET body = replace(body, 'Names, abstracts and files are not sent.', 'Names, abstracts and files are not sent.
- Editors check manuscripts for signs of duplication and manipulation. This happens on this site and in the editor''s browser; no manuscript is sent to another service for it. If a concern about research or publication ethics is raised, the journal keeps a confidential case file with the correspondence and evidence.') WHERE slug = 'privacy';
