INSERT INTO settings (key, value) VALUES
  ('name', 'Pakistan Journal of Social Sciences'),
  ('acronym', 'PJSS'),
  ('publisher', 'Pakistan Anthropological Association'),
  ('publisher_url', 'https://www.pakanthro.org'),
  ('introduction', 'Peer-reviewed research across the social sciences, published by the Pakistan Anthropological Association.'),
  ('labels', 'Double-anonymous peer review'),
  ('issn_online', ''), ('issn_print', ''), ('frequency', ''),
  ('licence_name', ''), ('licence_url', ''),
  ('contact_email', ''), ('address', ''),
  ('indexing', ''), ('author_links', ''),
  ('review_days', '28'),
  ('accepting', '1'),
  ('launched', '0');
INSERT INTO sections (title, position) VALUES ('Articles', 1), ('Review Essays', 2), ('Book Reviews', 3);
-- Unpublished pages are visible to editors only, until the text is confirmed.
INSERT INTO pages (slug, title, body, position, published) VALUES
  ('about', 'About the journal', 'The journal publishes original research across the social sciences. It is published by the Pakistan Anthropological Association.', 1, 1),
  ('guidelines', 'Author guidelines', '## Before you submit

- Remove author names and affiliations from the manuscript file, including the file properties.
- Submit work that is original and not under review elsewhere.
- Name every contributor on the submission form, in the order they should appear.

## Format

State the word limit, referencing style and file format here.', 2, 0),
  ('peer-review', 'Peer review', 'Editors first check each submission for scope and completeness. Suitable submissions go to independent reviewers. Authors and reviewers do not see each other''s names.

State the usual number of reviewers and the expected time to a decision here.', 3, 0),
  ('ethics', 'Publication ethics', 'State the policies on authorship, plagiarism, research with human participants, conflicts of interest, corrections and retractions here.', 4, 0),
  ('open-access', 'Open access and copyright', 'State the licence, who holds copyright, and any author fees here.', 5, 0),
  ('privacy', 'Privacy', 'State what personal data the journal holds, why, for how long, and whom to contact here.', 6, 0);
