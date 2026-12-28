-- Every file that was put into storage, until it is certain that something uses it
CREATE TABLE uploads (r2_key TEXT PRIMARY KEY, created_at TEXT NOT NULL);
-- Copies in Google Drive of files that were deleted for good. They stay listed until Drive has deleted them too
CREATE TABLE old_copies (backup_id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
-- Wrong passwords for one address, whether or not it has an account, and from whichever computer
CREATE TABLE login_tries (key TEXT PRIMARY KEY, fails INTEGER NOT NULL, tried_at TEXT NOT NULL, closed_until TEXT NOT NULL DEFAULT '');
