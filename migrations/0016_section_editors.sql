-- The editor who gets the new submissions of a section.
ALTER TABLE sections ADD COLUMN editor_id INTEGER REFERENCES users(id);
