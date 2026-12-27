-- Affiliations by their number in the Research Organization Registry
ALTER TABLE authors ADD COLUMN ror TEXT NOT NULL DEFAULT '';
-- Who knows whom during review. Fixed once a reviewer has been asked, because people agreed on these terms
ALTER TABLE submissions ADD COLUMN review_type TEXT NOT NULL DEFAULT 'double' CHECK (review_type IN ('double', 'single', 'open'));
-- What a reviewer says editors should keep in mind, and why someone declined
ALTER TABLE users ADD COLUMN conflicts TEXT NOT NULL DEFAULT '';
ALTER TABLE reviews ADD COLUMN decline_reason TEXT NOT NULL DEFAULT '';
-- Answers are kept with their questions as they were asked, so that later changes to the form do not change them
ALTER TABLE reviews ADD COLUMN answers TEXT NOT NULL DEFAULT '';
-- The number that ORCID gave the credit for this review
ALTER TABLE reviews ADD COLUMN orcid_code TEXT NOT NULL DEFAULT '';
CREATE TABLE review_questions (
  id INTEGER PRIMARY KEY, section_id INTEGER REFERENCES sections(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL, hint TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL CHECK (kind IN ('text', 'scale', 'yesno', 'choice')), choices TEXT NOT NULL DEFAULT '',
  required INTEGER NOT NULL DEFAULT 1, for_author INTEGER NOT NULL DEFAULT 0
);
-- Work of the office that belongs to no submission: settings, people, issues, texts. The site only ever adds to it
CREATE TABLE audit (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, name TEXT NOT NULL, action TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX audit_time ON audit(created_at);
CREATE INDEX events_time ON events(created_at);
INSERT OR IGNORE INTO settings (key, value) VALUES ('review_type', 'double');
