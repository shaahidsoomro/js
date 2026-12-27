-- Dates are UTC ISO 8601 text throughout.
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  given_name TEXT NOT NULL,
  family_name TEXT NOT NULL,
  affiliation TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  orcid TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_editor INTEGER NOT NULL DEFAULT 0,
  is_reviewer INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE tokens (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('verify', 'password')), expires_at TEXT NOT NULL);
CREATE INDEX tokens_user ON tokens(user_id);

CREATE TABLE sections (id INTEGER PRIMARY KEY, title TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, open INTEGER NOT NULL DEFAULT 1);
CREATE TABLE issues (
  id INTEGER PRIMARY KEY, volume INTEGER NOT NULL, number INTEGER NOT NULL, year INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', published_at TEXT,
  UNIQUE (volume, number)
);

CREATE TABLE submissions (
  id INTEGER PRIMARY KEY,
  submitter_id INTEGER NOT NULL REFERENCES users(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  issue_id INTEGER REFERENCES issues(id),
  title TEXT NOT NULL, abstract TEXT NOT NULL, keywords TEXT NOT NULL DEFAULT '', refs TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('submitted', 'in_review', 'revisions', 'accepted', 'scheduled', 'published', 'declined', 'withdrawn')),
  round INTEGER NOT NULL DEFAULT 1,
  pages TEXT NOT NULL DEFAULT '', doi TEXT NOT NULL DEFAULT '',
  submitted_at TEXT NOT NULL, published_at TEXT, updated_at TEXT NOT NULL
);
CREATE INDEX submissions_status ON submissions(status, updated_at);
CREATE INDEX submissions_submitter ON submissions(submitter_id);
CREATE INDEX submissions_issue ON submissions(issue_id, status);
CREATE UNIQUE INDEX submissions_doi ON submissions(doi) WHERE doi <> '';

CREATE TABLE authors (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, position INTEGER NOT NULL,
  given_name TEXT NOT NULL, family_name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE,
  affiliation TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', orcid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX authors_submission ON authors(submission_id, position);

CREATE TABLE files (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('manuscript', 'review', 'galley')), round INTEGER NOT NULL DEFAULT 1,
  r2_key TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX files_submission ON files(submission_id, kind);

CREATE TABLE reviews (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES users(id), round INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'accepted', 'declined', 'completed', 'cancelled')),
  due_at TEXT NOT NULL, recommendation TEXT, comments_author TEXT NOT NULL DEFAULT '', comments_editor TEXT NOT NULL DEFAULT '',
  file_id INTEGER REFERENCES files(id), invited_at TEXT NOT NULL, completed_at TEXT, reminded_at TEXT,
  UNIQUE (submission_id, reviewer_id, round)
);
CREATE INDEX reviews_reviewer ON reviews(reviewer_id, status);
CREATE INDEX reviews_due ON reviews(status, due_at);

CREATE TABLE decisions (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, round INTEGER NOT NULL,
  editor_id INTEGER NOT NULL REFERENCES users(id), decision TEXT NOT NULL CHECK (decision IN ('accept', 'revisions', 'decline')),
  message TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX decisions_submission ON decisions(submission_id);
CREATE TABLE events (id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id), action TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX events_submission ON events(submission_id);

CREATE TABLE announcements (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, published_at TEXT NOT NULL);
CREATE TABLE pages (slug TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, published INTEGER NOT NULL DEFAULT 0);
CREATE TABLE board (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, affiliation TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0);

CREATE TABLE usage_daily (submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, day TEXT NOT NULL, views INTEGER NOT NULL DEFAULT 0, downloads INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (submission_id, day)) WITHOUT ROWID;
CREATE INDEX usage_day ON usage_daily(day);

CREATE TABLE outbox (id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, next_at TEXT NOT NULL, sent_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '');
CREATE INDEX outbox_pending ON outbox(next_at) WHERE sent_at IS NULL;

-- Published articles only; rowid is the submission ID
CREATE VIRTUAL TABLE article_search USING fts5(title, authors, keywords, abstract, doi, tokenize = 'unicode61 remove_diacritics 2');
