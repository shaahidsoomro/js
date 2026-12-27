-- Visits for each day, and in one row the total. Nothing about the visitors is stored.
CREATE TABLE visits (day TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('ticker', 'Welcome to the {journal} | /p/about
Published twice a year, free to read | /issues
Get each new issue by email | /alerts'),
  ('ticker_ur', ''), ('ticker_news', '1'), ('visits_shown', '1');

UPDATE pages SET body = replace(body, '## Cookies', '- The site counts visits for each day, and shows the number at the foot of the page. The count holds no names, addresses or other details of visitors.
- When you choose a machine translation, your browser makes it on your own device. The text you read is not sent to a translation service. Your browser keeps the language file and your choice of language.

## Cookies') WHERE slug = 'privacy' AND body NOT LIKE '%counts visits%';
