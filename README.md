# Journal of Integrative Humanities and Social Sciences

A complete journal website that runs on Cloudflare: public site, submissions, double-anonymous peer review, editorial decisions, issues and publication.

| Need | Cloudflare service |
|---|---|
| Application, pages and scheduled jobs | Workers (TypeScript, Hono) |
| Database and article search | D1 (SQLite with FTS5) |
| Manuscripts and published PDFs | R2 (private bucket) |
| Email | Email Service |
| Sign-in limits | Rate limiting binding |

**Use the Workers Paid plan.** Checking a password takes more processor time than the free plan allows for one request, and the free plan sends email only to addresses you have verified in your account.

## Put it online

You need Node.js 22 or later and a Cloudflare account with R2 switched on.

1. `npm install`, then `npx wrangler login`
2. `npx wrangler d1 create jihss`, and copy the ID it prints into `database_id` in `wrangler.jsonc`
3. `npx wrangler r2 bucket create jihss-files`
4. `npm run deploy`
5. `npx wrangler secret put SETUP_TOKEN`, and enter a long random value
6. Open `/setup` on the site, enter that value and create the first administrator. The page stops working once an administrator exists; then run `npx wrangler secret delete SETUP_TOKEN`
7. In the Cloudflare dashboard, open the Worker's settings and add a custom domain, such as `journal.pakanthro.org`. The domain must be in the same Cloudflare account
8. Under **Editorial office > Settings**, enter that address as *Public address of this site*

For email, set up a sending domain in Cloudflare Email Service, put the sender address in `MAIL_FROM` in `wrangler.jsonc`, and deploy again. Until then messages wait in the queue, and administrators can give people password links under **People**.

## Before launch

- Apply for an ISSN
- Complete the draft pages under **Content**: author guidelines, privacy, archiving. In any page, `{journal}` and `{acronym}` become the names in Settings
- Add the editorial board and frequency, and check the contact email
- Tick *The journal is launched* in Settings. Until then search engines are asked not to list the site

## Work on it

- `npm run seed` fills a local database with fictional content and prints a password
- `npm run dev` starts the site at http://localhost:8787
- `npm test` runs the tests in the Workers runtime; `npm run typecheck` checks types

`src/routes` holds the pages by audience: `public`, `feeds` (OAI-PMH, RSS, sitemap), `account`, `workspace` (authors and reviewers) and `editor`. `migrations` holds the database schema; add a new numbered file for each change and never edit one that has been applied.

## Rules the code enforces

- Editors cannot open, decide on or publish a submission they wrote or sent
- Reviewers never see author names, the cover note or the uploaded file name. They can still see names written inside a file, so check each manuscript before inviting reviewers
- Authors see reviewers' comments only after a decision, and never see their names, confidential comments or attachments
- Unpublished files are served only to people with a role in that submission

## Not included

Compared with Open Journal Systems, this site has no DOI registration with Crossref (enter DOIs you have registered), payments, subscriptions, copyediting stages, plugins, import from OJS, PKP Preservation Network archiving (it accepts only OJS journals), or languages other than English.
