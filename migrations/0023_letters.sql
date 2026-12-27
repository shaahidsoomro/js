-- When the author should send a revision back
ALTER TABLE decisions ADD COLUMN due_on TEXT NOT NULL DEFAULT '';

-- Each decision now has its own email. One that still waits is kept as finished text
UPDATE outbox SET template = 'text', body = 'Dear ' || json_extract(body, '$.name') || ',' || char(10, 10) || 'The editor has made a decision on "' || json_extract(body, '$.title') || '": ' || json_extract(body, '$.decision') || '.' || char(10, 10) || json_extract(body, '$.message') || char(10, 10) || json_extract(body, '$.link')
WHERE template = 'decision' AND json_valid(body);

-- The Association's full address and its registration, unless someone has changed or filled them in already
UPDATE settings SET value = 'Pakistan Anthropological Association
Office No. 7 & 9, Third Floor, Block B-1, Extension
Multi Garden B-17
Islamabad, Pakistan' WHERE key = 'address' AND replace(value, char(13), '') = 'Pakistan Anthropological Association
Multi Garden B-17
Islamabad, Pakistan';
INSERT INTO settings (key, value) VALUES ('publisher_registration', 'Registered charity under the Islamabad Capital Territory Charities Act, 2021 (CRRFA/ICT/428 of 2025)')
ON CONFLICT DO UPDATE SET value = excluded.value WHERE settings.value = '';

-- The emails now say what these letters repeated. Letters that someone changed stay as they are
UPDATE letters SET body = 'A copyeditor will now prepare the text and may have questions for you. After that you will receive a proof to approve. You can follow each step on your dashboard.' WHERE name = 'Accept' AND body = 'Having read the reviews, I am pleased to accept "{title}" for publication in {journal}.

A copyeditor will now prepare the text and may have questions for you. After that you will receive a proof to approve. You can follow each step on your dashboard.

Thank you for sending us your work.';
UPDATE letters SET body = 'The reviewers ask for small changes before I can make a final decision. The most important points are:

[[List the main points]]

If you disagree with a comment, please explain why in your response letter.' WHERE name = 'Minor revisions' AND body = 'The reviewers see value in your manuscript and ask for small changes before I can make a final decision.

The most important points are:

[[List the main points]]

Please send the revised manuscript through your dashboard by [[date]], with a reply that says how you dealt with each comment. If you disagree with a comment, please explain why.';
UPDATE letters SET body = 'The manuscript needs substantial work before I can consider it for publication. The most important points are:

[[List the main points]]

The revised version will probably go to the reviewers again, and acceptance is not certain.' WHERE name = 'Major revisions' AND body = 'The reviewers find your topic promising, but the manuscript needs substantial work before I can consider it for publication.

The most important points are:

[[List the main points]]

Please send the revised manuscript through your dashboard by [[date]], with a reply that says how you dealt with each comment. The revised version will probably go to the reviewers again, and acceptance is not certain.';
UPDATE letters SET body = 'The main reasons are:

[[Give the main reasons]]

Our peer review policy explains how to appeal.' WHERE name = 'Decline after review' AND body = 'Having read the reviews, I am sorry to tell you that we cannot publish "{title}".

The main reasons are:

[[Give the main reasons]]

The reviewers'' comments are on your dashboard. I hope they help you to develop the work further. Our peer review policy explains how to appeal.';
UPDATE letters SET body = 'The manuscript falls outside what {journal} publishes.

[[Explain why it falls outside the scope]]

This is not a judgement of the quality of your work.' WHERE name = 'Decline without review: outside the scope' AND body = 'I have read your manuscript and decided not to send it to reviewers, because it falls outside what {journal} publishes.

[[Explain why it falls outside the scope]]

This is not a judgement of the quality of your work. I am telling you now so that you can send it to a more suitable journal without delay.';
UPDATE letters SET body = 'Parts of the manuscript are too close to texts that were already published.

[[Name the passages and the sources]]

If you think this is a mistake, please reply to this message and explain. Our publication ethics page describes what we expect.' WHERE name = 'Decline without review: overlap with other texts' AND body = 'I have not sent your manuscript to reviewers, because parts of it are too close to texts that were already published.

[[Name the passages and the sources]]

If you think this is a mistake, please reply to this message and explain. Our publication ethics page describes what we expect.';
