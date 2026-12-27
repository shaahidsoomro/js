-- Separate declarations. The old column stays for submissions that used it.
ALTER TABLE submissions ADD COLUMN funding TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN conflicts TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN ethics TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN data_access TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN ai_use TEXT NOT NULL DEFAULT '';

-- Corrections, expressions of concern and retractions, shown with the published article.
CREATE TABLE notices (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('correction', 'concern', 'retraction')), body TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX notices_submission ON notices(submission_id);

-- Two-step sign-in. totp_step is the last 30-second step used, so that no code works twice.
ALTER TABLE users ADD COLUMN totp_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN totp_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN totp_step INTEGER NOT NULL DEFAULT 0;
CREATE TABLE recovery_codes (code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX recovery_codes_user ON recovery_codes(user_id);
-- A session waits for its code after the password was right.
ALTER TABLE sessions ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;

-- Daily copy of the database in Google Drive.
ALTER TABLE mailbox ADD COLUMN data_at TEXT NOT NULL DEFAULT '';
ALTER TABLE mailbox ADD COLUMN data_error TEXT NOT NULL DEFAULT '';
INSERT INTO settings (key, value) VALUES ('last_data', ''), ('backup_account', ''), ('backup_folder', '');
UPDATE settings SET value = COALESCE((SELECT address FROM mailbox), '') WHERE key = 'backup_account';
UPDATE settings SET value = COALESCE((SELECT backup_folder FROM mailbox), '') WHERE key = 'backup_folder';

UPDATE pages SET body = replace(body, 'The submission form asks for funding sources, conflicts of interest, ethical approval and consent. Also state whether readers can obtain the data.', 'The submission form asks for five statements: funding, conflicts of interest, ethical approval and consent, data availability, and use of AI tools. They are published with the article.') WHERE slug = 'guidelines';
UPDATE pages SET body = replace(body, '- The file shows no author names.', '- The text shows no author names. Names saved in the file’s properties, comments and tracked changes are removed for you.') WHERE slug = 'guidelines';
UPDATE pages SET body = replace(body, '- Funding, conflicts of interest, consent and ethical approval are stated.', '- All five declarations are complete.') WHERE slug = 'guidelines';
UPDATE pages SET body = replace(body, 'stores backup copies of uploaded files.', 'stores backup copies of uploaded files and of the journal’s records.') WHERE slug = 'privacy';
UPDATE pages SET body = replace(body, 'Passwords are stored only in a scrambled form that cannot be read back.', 'Passwords are stored only in a scrambled form that cannot be read back. If you turn on two-step sign-in, we also store the key shared with your authenticator app.') WHERE slug = 'privacy';
