-- When the queues and the daily work last ran. Any visit starts them when they are due.
INSERT INTO settings (key, value) VALUES ('last_queue', ''), ('last_daily', '');
UPDATE pages SET body = replace(body, 'Cloudflare hosts the site and delivers its email. To do so it handles technical data such as IP addresses, and may do this outside Pakistan.', 'Cloudflare hosts the site and Resend delivers its email. To do so they handle technical data such as IP addresses, email addresses and the text of messages, and may do this outside Pakistan.') WHERE slug = 'privacy';
