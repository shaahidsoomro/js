-- Urdu for what the office writes
ALTER TABLE issues ADD COLUMN title_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE issues ADD COLUMN description_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE sections ADD COLUMN title_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE sections ADD COLUMN description_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE board ADD COLUMN name_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE board ADD COLUMN role_ur TEXT NOT NULL DEFAULT '';
ALTER TABLE board ADD COLUMN affiliation_ur TEXT NOT NULL DEFAULT '';
-- Wrong codes at two-step sign-in, counted for each person until a right one
ALTER TABLE users ADD COLUMN code_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN code_locked_until TEXT NOT NULL DEFAULT '';
-- What a similarity service said about the manuscript of each round
CREATE TABLE similarity (
  submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  percent INTEGER NOT NULL CHECK (percent BETWEEN 0 AND 100),
  service TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL,
  PRIMARY KEY (submission_id, round)
);
-- When daily work that failed is tried again, and the limit that the author guidelines name
INSERT INTO settings (key, value) VALUES ('daily_retry', ''), ('similarity_limit', '19');
