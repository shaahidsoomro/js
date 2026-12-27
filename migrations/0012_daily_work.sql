-- Text typed into long forms and not sent yet. data is JSON: field name to text, or to a list of texts.
CREATE TABLE drafts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL,
  data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, key)
);

-- Reminders after the deadline, and to people who have not answered an invitation.
ALTER TABLE reviews ADD COLUMN late_reminders INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reviews ADD COLUMN asked_again INTEGER NOT NULL DEFAULT 0;

-- Setup steps that only a person can confirm.
INSERT INTO settings (key, value) VALUES ('checked_policies', ''), ('checked_urdu', '');

-- Letters that editors can start a decision from. [[ ]] marks what they must complete.
CREATE TABLE letters (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, decision TEXT NOT NULL CHECK (decision IN ('accept', 'revisions', 'decline')), body TEXT NOT NULL
);
INSERT INTO letters (name, decision, body) VALUES
('Accept', 'accept', 'Having read the reviews, I am pleased to accept "{title}" for publication in {journal}.

A copyeditor will now prepare the text and may have questions for you. After that you will receive a proof to approve. You can follow each step on your dashboard.

Thank you for sending us your work.'),
('Minor revisions', 'revisions', 'The reviewers see value in your manuscript and ask for small changes before I can make a final decision.

The most important points are:

[[List the main points]]

Please send the revised manuscript through your dashboard by [[date]], with a reply that says how you dealt with each comment. If you disagree with a comment, please explain why.'),
('Major revisions', 'revisions', 'The reviewers find your topic promising, but the manuscript needs substantial work before I can consider it for publication.

The most important points are:

[[List the main points]]

Please send the revised manuscript through your dashboard by [[date]], with a reply that says how you dealt with each comment. The revised version will probably go to the reviewers again, and acceptance is not certain.'),
('Decline after review', 'decline', 'Having read the reviews, I am sorry to tell you that we cannot publish "{title}".

The main reasons are:

[[Give the main reasons]]

The reviewers'' comments are on your dashboard. I hope they help you to develop the work further. Our peer review policy explains how to appeal.'),
('Decline without review: outside the scope', 'decline', 'I have read your manuscript and decided not to send it to reviewers, because it falls outside what {journal} publishes.

[[Explain why it falls outside the scope]]

This is not a judgement of the quality of your work. I am telling you now so that you can send it to a more suitable journal without delay.'),
('Decline without review: overlap with other texts', 'decline', 'I have not sent your manuscript to reviewers, because parts of it are too close to texts that were already published.

[[Name the passages and the sources]]

If you think this is a mistake, please reply to this message and explain. Our publication ethics page describes what we expect.');

UPDATE pages SET body = replace(body, '- **Submissions:** manuscripts, author details, declarations, messages and decisions.', '- **Submissions:** manuscripts, author details, declarations, messages and decisions. Text that you type but do not send is kept as a draft, which only you can see, and is deleted after 180 days.') WHERE slug = 'privacy';
