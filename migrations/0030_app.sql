UPDATE pages SET body = replace(body, '## How long we keep it', 'So that you can read without a connection, your browser also keeps copies of the last public pages and articles you opened. They stay on your device, and go when you clear the data of this site. Pages that need an account are never kept.

## How long we keep it') WHERE slug = 'privacy' AND body NOT LIKE '%without a connection%';
