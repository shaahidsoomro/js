-- The editor who handles a submission. Without one, it belongs to all editors.
ALTER TABLE submissions ADD COLUMN editor_id INTEGER REFERENCES users(id);
CREATE INDEX submissions_editor ON submissions (editor_id) WHERE editor_id IS NOT NULL;
