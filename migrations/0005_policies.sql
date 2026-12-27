-- Confirmed details, author guidelines, privacy statement, and Urdu titles
INSERT INTO settings (key, value) VALUES
  ('contact_email', 'journal@pakanthro.org'),
  ('frequency', 'Two issues per year (June and December)'),
  ('introduction_ur', '{journal} ({acronym}) پاکستان اینتھروپولوجیکل ایسوسی ایشن کا ہم مرتبہ جائزہ شدہ اور کھلی رسائی والا علمی جریدہ ہے۔ یہ بشریات، اس کی متعلقہ شاخوں، اور انسانی و سماجی علوم میں بین الشعبہ جاتی تحقیق کو فروغ دیتا ہے، اور تجربہ کار محققین کے ساتھ ساتھ ماہرینِ بشریات کی نئی نسل کے لیے اشاعت کے مواقع پیدا کرتا ہے۔'),
  ('plugin_social', '1'), ('plugin_related', '1'),
  ('social_facebook', 'https://www.facebook.com/pakanthro'), ('social_instagram', 'https://www.instagram.com/pakanthro'),
  ('social_linkedin', 'https://www.linkedin.com/company/pakanthro'), ('social_youtube', 'https://www.youtube.com/@pakanthro'), ('social_tiktok', 'https://www.tiktok.com/@pakanthro')
ON CONFLICT DO UPDATE SET value = excluded.value;

UPDATE pages SET title_ur = 'جریدے کے بارے میں' WHERE slug = 'about';
UPDATE pages SET title_ur = 'ہم مرتبہ جائزہ' WHERE slug = 'peer-review';
UPDATE pages SET title_ur = 'اشاعتی اخلاقیات' WHERE slug = 'ethics';
UPDATE pages SET title_ur = 'کھلی رسائی کی پالیسی' WHERE slug = 'open-access';
UPDATE pages SET title_ur = 'محفوظ کاری کی پالیسی' WHERE slug = 'archiving';

UPDATE pages SET body = body || '

The usual time from submission to a first decision is 6 to 8 weeks. The editor makes the final decision, taking the reviewers’ reports into account.

Editors do not handle manuscripts that they wrote, or that they have a personal or financial interest in. Another editor takes over.

## Similarity check

Manuscripts with a similarity index above 19% are normally returned to the authors. Editors read the report itself, because references, quotations and standard phrases can raise the figure.

## Appeals

An author who believes a decision rests on a factual or procedural error may write to the editorial office within 30 days, giving reasons. An editor who was not involved in the decision will consider the appeal.' WHERE slug = 'peer-review';

UPDATE pages SET body = body || '

## Copyright and reuse

Authors keep the copyright in their work and grant the journal the right to publish it first. Anyone may share and adapt the article, including commercially, as long as they credit the authors and the journal, link to the licence and state any changes.

Authors may post any version of their article, at any time, on a personal page or in a repository. Please link to the published version once it exists.

## Fees

{fees}' WHERE slug = 'open-access';

UPDATE pages SET title = 'Author guidelines', title_ur = 'مصنفین کے لیے ہدایات', published = 1, body = '{acronym} welcomes work in anthropology and across the humanities and social sciences. Articles may be written in English or Urdu.

## Types of article

- **Research Articles:** original research with a clear question, method and argument. 6,000 to 8,000 words.
- **Review Articles:** a critical synthesis of a body of literature. 5,000 to 8,000 words.
- **Field Notes & Ethnographic Reports:** concise reports from ongoing or completed fieldwork. 2,500 to 4,000 words.
- **Student & Emerging Scholar Forum:** papers and critical essays by graduate students and early-career researchers. 3,000 to 5,000 words.
- **Book Reviews:** 1,000 to 1,500 words.

Word counts include notes but not the abstract, tables or references.

## Preparing the manuscript

- Use Word, OpenDocument, RTF or LaTeX. A PDF is accepted for review, but an editable file is needed after acceptance.
- Use a 12-point font, 1.5 line spacing and numbered pages.
- Give a title, an abstract of 150 to 250 words, and four to six keywords.
- For an article in Urdu, also give the title and abstract in English.
- Follow the APA style (7th edition) for citations and references. Give the DOI of each source that has one.
- Number tables and figures, give each a title and source, and mention each in the text. Send images at 300 dpi or better, with a short description for readers who cannot see them.
- Transliterate words from other languages consistently and explain them at first use.
- Get written permission for any text, image or other material that belongs to someone else.

## Anonymous review

Reviewers and authors do not learn each other’s names. Before you upload the file:

- Remove author names, affiliations and acknowledgements.
- Refer to your own earlier work in the third person.
- Remove personal details from the file properties.

Author details go on the submission form only.

## Authorship

Name as an author everyone who contributed substantially to the research or writing, approved the final version and accepts responsibility for it. Thank other contributors in the acknowledgements after acceptance. Changes to the list of authors need the written agreement of all authors.

An ORCID iD is recommended for every author. Registration is free at [orcid.org](https://orcid.org).

## Research with people

State how participants gave informed consent, how you protect their identity, and which committee approved the research, with the reference number. If no approval was needed, explain why. Take particular care with children, communities at risk, sacred knowledge and images of people.

## Use of AI tools

- An AI tool cannot be an author.
- State which tools you used for writing, translation, analysis or images, and for what. Spelling and grammar checks need no statement.
- Authors remain responsible for everything in the article, including the accuracy of references.
- Never invent or alter data, quotations, field notes or images.

## Declarations

The submission form asks for funding sources, conflicts of interest, ethical approval and consent. Also state whether readers can obtain the data. Ethnographic data may stay closed to protect participants; say so if that is the reason.

## After you submit

- **Screening:** editors check scope, completeness, originality and similarity.
- **Peer review:** at least two independent reviewers read the manuscript. A first decision usually takes 6 to 8 weeks.
- **Revision:** send the revised manuscript with a reply to each point the reviewers raised.
- **Copyediting:** after acceptance, check the edited text and answer the copyeditor’s questions.
- **Proof:** approve the final PDF. Only errors can be corrected at this point.

You can follow every step on your dashboard.

## Corrections and withdrawal

You can withdraw a manuscript from your dashboard until a decision is made. If you find an error after publication, write to the editorial office. Corrections and retractions follow the [COPE guidelines](https://publicationethics.org) and stay linked to the article.

## Fees and licence

{fees}

Articles are published under the [Creative Commons Attribution 4.0 International License (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Authors keep the copyright.

## Checklist

- The work is original and not under review elsewhere.
- The file shows no author names.
- The abstract, keywords and references are complete.
- Funding, conflicts of interest, consent and ethical approval are stated.
- Every author has approved the submission.' WHERE slug = 'guidelines';

UPDATE pages SET title = 'Privacy statement', title_ur = 'رازداری کا بیان', published = 1, body = 'This statement explains what personal data {journal} holds and why. The Pakistan Anthropological Association, which publishes the journal, is responsible for it.

## What we hold

- **Account details:** name, email address, affiliation, country, ORCID iD, research interests and roles. Passwords are stored only in a scrambled form that cannot be read back.
- **Submissions:** manuscripts, author details, declarations, messages and decisions.
- **Reviews:** invitations, reports, recommendations and dates.
- **Payments, where a fee applies:** the amount, the reference and any receipt you upload. The journal never sees card numbers.
- **Reader counts:** daily totals of views and downloads for each article. These totals do not identify readers.

## Why we use it

We use these details to run peer review, to publish and preserve articles, to send messages about your submissions and reviews, and to keep the site secure. We do not sell personal data or use it for advertising.

## Who sees it

- Editors see submissions, author details and reviews. Editors who are authors of a submission cannot open it as editors.
- Reviewers see the manuscript without the author details. Authors see reviews without the reviewer’s name.
- Copyeditors see the accepted articles assigned to them.
- When an article is published, everyone can see the authors’ names, affiliations, countries and ORCID iDs. Email addresses are not shown.
- Published details are also shared with indexing services and, where the journal registers DOIs, with Crossref.
- Cloudflare hosts the site and delivers its email. To do so it handles technical data such as IP addresses, and may do this outside Pakistan.

## Cookies

The site uses one cookie to keep you signed in and one to remember your language. Your browser also stores your choice of colours and text size. None of these are used for tracking.

## How long we keep it

- Published articles and their author details stay public permanently, as part of the scholarly record.
- Records of submissions, reviews and decisions are kept so that the journal can answer questions about them later.
- Accounts are kept until you ask us to remove them.
- A sign-in ends after 14 days. The text of an email is deleted from the site once it is sent.

## Your choices

You can correct your details in your profile. Write to us to receive a copy of your data, to have it corrected or deleted, or to object to how it is used. We cannot delete details that belong to a published article or that we need to show how a decision was made, and will tell you if that is the case.

Questions and requests: [journal@pakanthro.org](mailto:journal@pakanthro.org).' WHERE slug = 'privacy';
