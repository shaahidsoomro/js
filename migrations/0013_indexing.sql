-- SHA-256 of a manuscript as stored, to notice the same file sent twice.
ALTER TABLE files ADD COLUMN digest TEXT NOT NULL DEFAULT '';
CREATE INDEX files_digest ON files (digest) WHERE digest <> '';

-- What Crossref said about a manuscript's title and the DOIs in its references. result is JSON.
CREATE TABLE lookups (submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE, result TEXT NOT NULL, created_at TEXT NOT NULL);

UPDATE pages SET body = replace(body, '- Published details are also shared with indexing services and, where the journal registers DOIs, with Crossref.', '- Published details are also shared with indexing services and, where the journal registers DOIs, with Crossref.
- To check references and find work that was already published, editors can send the title of a manuscript and the DOIs in its references to Crossref and doi.org. Names, abstracts and files are not sent.') WHERE slug = 'privacy';
