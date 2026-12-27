-- Google's own number for a person. It stays the same when their address changes.
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX users_google ON users (google_sub) WHERE google_sub IS NOT NULL;

UPDATE pages SET body = replace(replace(body,
  'we also store the key shared with your authenticator app.', 'we also store the key shared with your authenticator app. If you sign in with Google, we receive your name, email address and Google account number from Google. We never see your Google password, mail or files, and Google learns that you signed in here.'),
  'and one to remember your language.', 'and one to remember your language. Signing in with Google uses one more, for a few minutes.') WHERE slug = 'privacy';
