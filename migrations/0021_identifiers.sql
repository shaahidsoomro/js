-- Whether each DOI leads to its article: state is good, elsewhere, missing or unknown
CREATE TABLE doi_checks (
  submission_id INTEGER PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
  doi TEXT NOT NULL, state TEXT NOT NULL, found TEXT NOT NULL DEFAULT '', checked_at TEXT NOT NULL
);
-- The first page of each final PDF compared with the article's details, which Google Scholar reads. about: the details at that time
CREATE TABLE pdf_checks (
  file_id INTEGER PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  about TEXT NOT NULL, result TEXT NOT NULL, checked_at TEXT NOT NULL
);
-- What the public ISSN Portal says about the journal's numbers
CREATE TABLE issn_checks (issn TEXT PRIMARY KEY, result TEXT NOT NULL, checked_at TEXT NOT NULL);
-- Answers for applications that the site cannot know
CREATE TABLE pack_facts (key TEXT PRIMARY KEY, value TEXT NOT NULL);
