-- Signatures and the seal. A picture that a certificate shows is never changed: a new one gets a new row
CREATE TABLE certificate_images (id INTEGER PRIMARY KEY AUTOINCREMENT, mime TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);

-- One for each finished review. What it says is kept as it was on the day of issue. Numbers are never given out twice
CREATE TABLE certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES users(id), round INTEGER NOT NULL,
  name TEXT NOT NULL, affiliation TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', completed_on TEXT NOT NULL, issued_on TEXT NOT NULL,
  signers TEXT NOT NULL, issued_by INTEGER REFERENCES users(id),
  UNIQUE (submission_id, reviewer_id, round)
);
