-- Queued mail names its wording and keeps only the details, as JSON in body. Empty: body is the finished text.
ALTER TABLE outbox ADD COLUMN template TEXT NOT NULL DEFAULT '';
-- Wording that administrators have changed. The original wording is in src/lib/messages.ts.
CREATE TABLE messages (key TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL, button TEXT NOT NULL, updated_at TEXT NOT NULL);
