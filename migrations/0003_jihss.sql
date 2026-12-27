-- Journal of Integrative Humanities and Social Sciences.
-- {journal} and {acronym} in page text are replaced with the names in Settings.
ALTER TABLE sections ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN declarations TEXT NOT NULL DEFAULT '';

INSERT INTO settings (key, value) VALUES
  ('name', 'Journal of Integrative Humanities and Social Sciences'),
  ('acronym', 'JIHSS'),
  ('introduction', 'The {journal} ({acronym}), published by the Pakistan Anthropological Association (PAA), is a peer-reviewed, open-access academic journal dedicated to advancing anthropology, its allied branches, and interdisciplinary scholarship across the humanities and social sciences. Rooted in PAA’s commitment to scholarly publishing, research training, and academic mentorship, the journal fosters rigorous inquiry and creates accessible publication pathways for both established scholars and the next generation of anthropologists.'),
  ('labels', 'Open access; Double-anonymized peer review; Anthropology and allied disciplines'),
  ('licence_name', 'CC BY 4.0'),
  ('licence_url', 'https://creativecommons.org/licenses/by/4.0/'),
  ('contact_email', 'journal@pakanthro.org.pk'),
  ('phone', '+92 51 2765174'),
  ('address', 'Pakistan Anthropological Association
Multi Garden B-17
Islamabad, Pakistan')
ON CONFLICT DO UPDATE SET value = excluded.value;

UPDATE sections SET title = 'Research Articles', position = 1 WHERE title = 'Articles';
UPDATE sections SET title = 'Review Articles', position = 2 WHERE title = 'Review Essays';
UPDATE sections SET position = 5 WHERE title = 'Book Reviews';
INSERT INTO sections (title, position, description) VALUES
  ('Field Notes & Ethnographic Reports', 3, 'Concise, empirically grounded reports from ongoing or completed fieldwork. Double-anonymized peer review.'),
  ('Student & Emerging Scholar Forum', 4, 'Original papers and critical essays authored by graduate students and early-career researchers. Double-anonymized peer review.');

UPDATE pages SET title = 'About the journal', published = 1, body = '## Focus and scope

The {journal} ({acronym}) provides a scholarly forum for original research, ethnographic studies, critical reviews, and theoretical perspectives centered primarily on **anthropology and its allied disciplines**, while welcoming integrative scholarship from across the humanities and social sciences.

Areas of interest include, but are not limited to:

- **Core Anthropology:** Social and Cultural Anthropology, Linguistic Anthropology, Biological/Physical Anthropology, and Archaeology
- **Applied & Specialized Branches:** Medical Anthropology, Environmental and Ecological Anthropology, Economic and Political Anthropology, Digital Anthropology, Visual Anthropology, and Anthropology of Religion
- **Allied Social Sciences:** Sociology, Development Studies, Gender Studies, Folklore, Heritage Studies, and Area Studies
- **Integrative Humanities:** History, Cultural Studies, Philosophy, Literature, Ethics, and Public Policy

## About the publisher

The {journal} ({acronym}) is published by the [Pakistan Anthropological Association (PAA)](https://www.pakanthro.org), a registered charity under the Islamabad Capital Territory Charities Act, 2021 (certificate no. CRRFA/ICT/428 of 2025).

PAA is dedicated to promoting anthropology through student welfare, academic mentorship, research training, professional development, scholarly publishing, conferences, and collaborative knowledge-sharing initiatives, while creating accessible opportunities for the next generation of anthropologists.

For general enquiries to the Association, write to [info@pakanthro.org](mailto:info@pakanthro.org).

## Commitment to emerging scholars

In alignment with PAA’s mission of mentorship and accessible academic development, {acronym} actively encourages submissions from students, early-career researchers, and field practitioners alongside senior academics, providing constructive, double-anonymized peer review feedback aimed at strengthening scholarly rigor and research capacity.' WHERE slug = 'about';

UPDATE pages SET published = 1, body = 'All manuscripts submitted to {acronym} undergo an initial editorial screening to evaluate alignment with the journal’s scope, academic quality, and originality, including a plagiarism check.

Manuscripts passing initial screening are sent to at least **two independent external reviewers** under a **double-anonymized (double-blind) peer review** process, where the identities of both authors and reviewers remain confidential.' WHERE slug = 'peer-review';

UPDATE pages SET title = 'Open access policy', published = 1, body = 'This journal provides immediate open access to its content on the principle that making research freely available to the public supports a greater global exchange of knowledge.

All articles are published under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).' WHERE slug = 'open-access';

UPDATE pages SET title = 'Publication ethics and malpractice statement', published = 1, body = '{acronym} adheres to the ethical guidelines established by the [Committee on Publication Ethics (COPE)](https://publicationethics.org). Authors must ensure their submissions are original, unpublished, and not under consideration elsewhere.

For ethnographic and field-based research involving human participants, authors must explicitly declare informed consent, confidentiality safeguards, and institutional ethical approvals where applicable. Conflicts of interest and funding sources must also be disclosed.

Fabrication, falsification, citation manipulation, and plagiarism will result in immediate rejection or retraction.' WHERE slug = 'ethics';

INSERT INTO pages (slug, title, body, position, published) VALUES ('archiving', 'Archiving policy', 'Name the preservation service here once the journal has joined one. The PKP Preservation Network accepts only journals that run on Open Journal Systems, so it is not available to this site.', 7, 0);
