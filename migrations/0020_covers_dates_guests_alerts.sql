-- Issue covers. The picture is in file storage; cover_copy is its copy in Google Drive.
ALTER TABLE issues ADD COLUMN cover_key TEXT NOT NULL DEFAULT '';
ALTER TABLE issues ADD COLUMN cover_alt TEXT NOT NULL DEFAULT '';
ALTER TABLE issues ADD COLUMN cover_size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE issues ADD COLUMN cover_copy TEXT NOT NULL DEFAULT '';
ALTER TABLE issues ADD COLUMN cover_copy_at TEXT NOT NULL DEFAULT '';

-- Publication on a set date: when, who asked for it, and why it could not be done
ALTER TABLE issues ADD COLUMN publish_at TEXT;
ALTER TABLE issues ADD COLUMN publish_by INTEGER REFERENCES users(id);
ALTER TABLE issues ADD COLUMN publish_error TEXT NOT NULL DEFAULT '';
CREATE INDEX issues_planned ON issues(publish_at) WHERE publish_at IS NOT NULL;

-- Special issues: authors can send papers for one until the end of call_until (a day, in Pakistan time)
ALTER TABLE issues ADD COLUMN call_until TEXT NOT NULL DEFAULT '';
CREATE TABLE guest_editors (
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, PRIMARY KEY (issue_id, user_id)
) WITHOUT ROWID;
CREATE INDEX guest_editors_user ON guest_editors(user_id);
ALTER TABLE submissions ADD COLUMN special_id INTEGER REFERENCES issues(id);
CREATE INDEX submissions_special ON submissions(special_id) WHERE special_id IS NOT NULL;
-- What a guest editor advises. A journal editor decides.
CREATE TABLE advice (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, round INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id), decision TEXT NOT NULL CHECK (decision IN ('accept', 'revisions', 'decline')),
  message TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE (submission_id, round, user_id)
);

-- Readers who asked for new issues by email. The token is only good for confirming and leaving.
CREATE TABLE subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE, token TEXT NOT NULL UNIQUE,
  asked_at TEXT NOT NULL, confirmed_at TEXT
);
-- The last subscriber who got the email about this issue. NULL when there is nothing to send.
ALTER TABLE issues ADD COLUMN alert_next INTEGER;
CREATE INDEX outbox_alerts ON outbox(created_at) WHERE template = 'alert';

UPDATE pages SET body = replace(body, '## Cookies', '- If you ask for new issues by email, the journal stores your email address for that purpose only. Every such email has a link that deletes the address. An address that is never confirmed is deleted after seven days.

## Cookies') WHERE slug = 'privacy' AND body NOT LIKE '%new issues by email%';
