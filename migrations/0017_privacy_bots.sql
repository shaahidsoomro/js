UPDATE pages SET body = replace(body, '## Cookies', '- To keep out automated sign-ups, Cloudflare Turnstile checks the browser of people who create an account or ask for a new password. It receives technical data such as the IP address, and does not use it for advertising.

## Cookies') WHERE slug = 'privacy' AND body NOT LIKE '%Turnstile%';
