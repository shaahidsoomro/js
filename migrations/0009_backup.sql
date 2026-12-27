-- Copies of uploaded files in the Google Drive of the connected mailbox.
ALTER TABLE mailbox ADD COLUMN backup INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mailbox ADD COLUMN backup_folder TEXT NOT NULL DEFAULT '';
ALTER TABLE mailbox ADD COLUMN backup_error TEXT NOT NULL DEFAULT '';
-- backup_id: the copy in Drive. backup_at: when it was copied or, before that, when to try next.
ALTER TABLE files ADD COLUMN backup_id TEXT NOT NULL DEFAULT '';
ALTER TABLE files ADD COLUMN backup_at TEXT NOT NULL DEFAULT '';
