-- The Google mailbox that sends the journal's email. The token is encrypted with the Google client secret.
CREATE TABLE mailbox (
  id INTEGER PRIMARY KEY CHECK (id = 1), address TEXT NOT NULL, token TEXT NOT NULL,
  connected_at TEXT NOT NULL, last_error TEXT NOT NULL DEFAULT ''
);
UPDATE pages SET body = replace(body, 'Cloudflare hosts the site and Resend delivers its email.', 'Cloudflare hosts the site and Google Workspace delivers its email.') WHERE slug = 'privacy';
