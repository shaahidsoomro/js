# Journal of Integrative Humanities and Social Sciences

A complete journal website that runs on Cloudflare: public site, submissions, double-anonymous, single-anonymous or open peer review, editorial decisions, copyediting, proofs, issues and publication, in English and Urdu.

| Need | Service |
|---|---|
| Application and pages | Workers (TypeScript, Hono) |
| Database and article search | D1 (SQLite with FTS5) |
| Manuscripts and published PDFs | Workers KV (private) |
| Email | Gmail API, from a Google Workspace mailbox |
| Sign-in limits | Rate limiting binding |

It runs on Cloudflare's free plan and your Google Workspace. Know their limits:

- **Files:** 1 GB in total for the whole Cloudflare account. *Settings* shows how much the journal uses
- **Email:** 2,000 a day for each Workspace mailbox (500 on a trial). Messages over the limit wait and are sent later. Emails to readers about a new issue take at most 400 a day (`DAILY_ALERTS` in `src/lib/alerts.ts`)
- **Daily work, planned issues and retries** (reminders, waiting email, DOI registration) start when someone visits the site, not at a fixed time
- **Sign-in:** checking a password takes more processor time than the free plan allows for regular use. If people see Cloudflare error 1102 when signing in, move to Workers Paid and deploy again

## Put it online

You need Node.js 22 or later, a Cloudflare account and a Google Workspace mailbox.

1. `npm install`, then `npx wrangler login`
2. `npx wrangler d1 create jihss` and `npx wrangler d1 create jihss-practice`, and copy the IDs they print into `database_id` in `wrangler.jsonc`. The second database holds the practice journal
3. `npx wrangler kv namespace create jihss-files`, and copy the ID it prints into `kv_namespaces` in `wrangler.jsonc`
4. `npm run deploy`
5. `npx wrangler secret put SETUP_TOKEN`, and enter a long random value
6. Open `/setup` on the site, enter that value and create the first administrator. The page stops working once an administrator exists; then run `npx wrangler secret delete SETUP_TOKEN`
7. The site opens at `journal.pakanthro.org`, set under `routes` in `wrangler.jsonc`. `pakanthro.org` must be in the same Cloudflare account; if it is not, remove that line before step 4 and deploy to a `workers.dev` address
8. Under **Editorial office > Settings**, enter that address as *Public address of this site*

### Email

1. In [Google Cloud](https://console.cloud.google.com), signed in to your Workspace, create a project and enable the **Gmail API**
2. Under **Google Auth Platform**, set the audience to **Internal**, and add the `gmail.send` scope
3. Create an OAuth client of type **Web application** with the redirect address `https://journal.pakanthro.org/editor/settings/mail/return`
4. `npx wrangler secret put GOOGLE_CLIENT_ID`, then the same for `GOOGLE_CLIENT_SECRET`
5. In **Editorial office > Settings > Email**, choose *Connect Google mailbox* and sign in as the mailbox that should send

The site can only send, and only from that mailbox. The permission is stored encrypted. `MAIL_FROM` in `wrangler.jsonc` is the sender; if it is an alias, the mailbox must have it under Gmail's *Send mail as*. Changing the mailbox's password cancels the connection, so connect again afterwards. Until a mailbox is connected, messages wait in the queue, and administrators can give people password links under **People**.

### Sign in with Google

The buttons *Sign up with Google* and *Sign in with Google* appear once this is set up. It needs a Google client of its own: the one for email is open to the Workspace only.

1. In [Google Cloud](https://console.cloud.google.com), create a **second project**, for example "JIHSS sign-in"
2. Under **Google Auth Platform**, enter the journal's name and contact address, set the audience to **External**, and choose *Publish app*. Until it is published, only listed test users can sign in. Add no scopes: name and email address need no review by Google
3. Create an OAuth client of type **Web application** with the redirect address `https://journal.pakanthro.org/login/google/return`
4. `npx wrangler secret put GOOGLE_SIGNIN_CLIENT_ID`, then the same for `GOOGLE_SIGNIN_CLIENT_SECRET`

New people check their details and accept the privacy statement before an account is made. Someone who already has an account under the same Gmail or Workspace address gets into that account. Two-step sign-in still asks for its code. To turn the buttons off, delete either secret.

### Protection against bots

- **Check for people:** creating an account and asking for a new password need Cloudflare Turnstile. Make a *Managed* widget for the site's address under **Turnstile** in Cloudflare, put its site key in `TURNSTILE_SITE_KEY` in `wrangler.jsonc`, and run `npx wrangler secret put TURNSTILE_SECRET`. Without both, the check is off
- **Limits:** the site allows ten attempts a minute for each address on the sign-in, registration and password forms
- **Firewall rules** in the Cloudflare zone, for the journal's address only: one blocks addresses that send these forms too often, one blocks scanners that look for secrets and WordPress
- **Confirmed addresses:** nobody can sign in before opening the link sent to their address. This includes people who sign up with Google
- **Unconfirmed accounts** are deleted after 14 days

### Backup

1. In the same Google Cloud project, enable the **Google Drive API**, and add the `drive.file` scope
2. In **Editorial office > Settings > File storage**, choose *Turn on backup* and allow both permissions

Every upload is then copied to a private folder in the Drive of that mailbox, within minutes. The site can see only the files it puts there. Once a day it looks for copies that have disappeared and makes them again. A file that is lost from the site is put back from its copy when someone opens it. Do not share the folder: it holds unpublished manuscripts, reviewers' files and names of authors.

The database (submissions, reviews, accounts, pages, settings) is copied to the same folder once on every day that the site is visited, and copies are kept for 30 days. The same file can be downloaded at any time under **Settings > Export**. It is JSON: each table with its columns and rows. Passwords, sign-in keys and waiting email are left out.

#### Restore the database

For a mistake in the last 7 days, let Cloudflare take the database back: `npx wrangler d1 time-travel restore jihss --timestamp=...`. This also undoes everything since then.

If the database itself is lost:

1. Create a new one, put its ID in `wrangler.jsonc`, and run `npm run deploy`
2. `node dev/restore.mjs journal-records.json > restore.sql`. This file **replaces** everything in the database it is run on
3. `npx wrangler d1 execute jihss --remote --file restore.sql`
4. Set `SETUP_TOKEN` again and open `/setup` to get in with your own email address. The end of `restore.sql` lists who else was an administrator
5. Connect the mailbox again with the same Google account. Uploaded files are then found in its Drive. Everyone else chooses a new password with *Forgot your password?*

Delete `restore.sql` and the JSON file afterwards: they show who reviewed what.

### Two-step sign-in

Anyone can turn it on under **Profile**, and every administrator should. It works with any authenticator app. Someone who has lost both the phone and the recovery codes needs an administrator, who can turn it off under **People**. Five wrong codes in a row close the account to codes from the app for 15 minutes, then for twice as long each time, up to a day, and its owner gets an email; recovery codes keep working. Ten wrong passwords in a row close an address to password sign-in for five minutes, then for up to an hour, whichever computers they came from; a link from *Forgot your password?* or Google still opens the account. If the only administrator is locked out:

```
npx wrangler d1 execute jihss --remote --command "UPDATE users SET totp_on = 0, totp_secret = '' WHERE email = '...'"
```

## Before launch

**Editorial office > Setup and health** lists these steps, ticks off what is done, and shows whether email, backups, storage and daily work are in order.

- Apply for an ISSN
- Read every page under **Content** and confirm the figures in it: word counts, June and December, the 19% similarity limit, 6 to 8 weeks to a decision, and 30 days to appeal
- Ask a fluent Urdu speaker to read the Urdu interface (`src/lib/ur.ts`) and introduction
- Complete the draft archiving page, and add the editorial board
- Tick *The journal is launched* in Settings. Until then search engines are asked not to list the site

## Daily work

- **Needs your attention:** the first page of the editorial office shows what waits for a person, most urgent first. Editors never see cards about their own papers
- **Simple and Advanced:** Simple shows the everyday screens only, Advanced all of them. Everyone chooses at the top of the office; new accounts start with Simple. It changes what is shown, not what someone may do
- **Search:** one box finds submissions, people, issues, texts, screens and settings, as far as the person may open them
- **Steps:** sending a manuscript, publishing an issue and setting up the journal go one step at a time, with a progress bar, and can be stopped and continued later
- **Undo:** the message after a change has an *Undo* button, and *Undo and trash* lists the changes of the last day. Email about such a change waits ten minutes; once it has left, or someone changed the same thing again, undoing is refused. Publishing cannot be undone. See `src/lib/undo.ts`
- **Preview:** issues, articles, pages, announcements, notices and decision emails can be seen before they are published or sent
- **Trash:** deleted announcements, letters, empty issues and submissions (new, declined or withdrawn, by administrators) can be restored for 30 days
- **Summary email:** editors and copyeditors can choose one email a day or a week under *Profile*. Everything else is still sent at once
- **Practice journal:** a sample journal with its own database, where editors can play every role. No email leaves it. See `src/lib/practice.ts`
- **Help:** every office screen, and every screen of authors, reviewers and copyeditors, starts with *Help with this page*. The texts are in `src/lib/help.ts`
- **Handling editor:** each submission can have one editor, chosen on its page, or by itself when its section has an editor under *Settings > Sections*. Its messages then go to that person instead of every editor, and *Mine* shows what someone handles. All editors can still open and act on every submission except their own, so that someone can step in. If the person stops being an editor, the submission goes back to all editors
- **Board:** *Submissions > Board* shows every open submission by stage, whom it waits for, and for how long nothing has happened. Dragging a card, or its *Move* menu, moves it, or opens the form for the decision, reviewer or issue that the move needs
- **Reminders to reviewers:** three days before the deadline; once after a week without an answer to the invitation; and after the deadline up to three times, at least five days apart. Editors can also send one with *Remind*, at most once a day. If the day's work fails, the site tries it again after an hour
- **Email that fails** is tried six times. After that it waits under **Settings > Waiting email**, where an administrator can send it again or delete it
- **Production steps:** when an editor changes the step by hand or on the board, the author or the copyeditor who has to act gets an email, held for ten minutes so that it can be undone
- **Files** that no form ended up using are deleted after a day. Copies in Google Drive of files deleted for good are removed too; what Drive refuses is tried again each day and shown under **Setup and health**
- **Undo** needs the same rights as the change itself, and never puts an article back into an issue that has been published
- **Own papers:** an administrator cannot restore or delete a paper they wrote, and the log leaves out integrity cases that are kept from them
- **Dates** are those of Pakistan, also in citations, indexes and DOIs
- **Review dates:** editors and guest editors can change the date of an open review; the reviewer gets an email and the reminders start again. Someone who declined, or whose review was cancelled, can be invited again in the same round
- **Close and reopen:** a paper that waits for its author (a revision, or production) can be closed, which keeps it as withdrawn. Declined and withdrawn papers can be reopened, for example after an appeal: a closed one returns to the step it had reached, others go back to the editors. The author gets an email each time
- **Limits against abuse:** one account can send five new submissions in 24 hours, and signing in to an unconfirmed account sends at most one new link an hour
- **Letters:** decisions can start from a shared letter under **Letters**. Parts in `[[ ]]` must be completed before the decision can be sent
- **Drafts:** submissions, revisions, reviews and decisions save themselves while people type. Chosen files are not saved. Only the writer can see a draft; it is deleted when the form is sent, or after 180 days, and is not part of the backup

## Workspaces

Everyone lands on **Dashboard** after signing in. It opens with what waits for that person, and has a tab for each kind of work they do (`src/routes/dashboard.tsx`).

| Role | Where they work | What it shows |
| --- | --- | --- |
| Reader | Dashboard, Reading | the newest issue, calls, announcements, email alerts, and how to submit or offer to review |
| Author | Your submissions | how far each paper has come, who has it now, a button when it is their turn, and views and downloads of published articles |
| Reviewer | Your reviews | invitations and reviews with the days left, finished reviews, certificates, the reviewer profile |
| Copyeditor | Copyediting and proofs | articles by whose turn it is |
| Guest editor | Special issues | papers that need reviewers or a recommendation |
| Editor | Editorial office | tasks, papers at each stage, next dates, latest changes, all open submissions |
| Administrator | Editorial office | the same, and accounts, email and backup |
| Publisher | Publisher office | numbers for this year and last, papers at each stage, readership, issues and indexing, without names |

A person can have several roles. Nobody sees their own paper as an editor, and authors learn nothing about reviewers.

## Announcement bar, languages and visits

- **Announcement bar** above the header of public pages: lines typed under Content, then open calls and the announcements of the last 90 days. It has a pause button, stops while someone points at it, and stands still for readers whose device asks for less motion.
- **More languages**: 11 machine translations, made in the reader's browser by [Bergamot](https://github.com/browsermt/bergamot-translator), the free engine of Firefox Translations, with Mozilla's language files (both MPL 2.0). No key, no fee, no limit, and no text leaves the browser. Only public pages offer it. Names, citations, references and DOIs stay as they are. On the Urdu pages, whose menus are written by hand, the engine fills in the texts that exist only in English. `npm run languages` fetches the files (about 230 MB) into `public/languages`, checks them against `dev/languages.json`, and is part of `npm run deploy`. To add a language, add its files there, its name in `src/lib/front.ts` and its menu words in `public/translate.js`.
- **Visits** in the footer: arrivals from outside the site, without robots, editors or administrators. Only a number for each day is stored. See `src/lib/front.ts`.

## Installable app

The site is a progressive web app: `/manifest.webmanifest` (`src/routes/feeds.ts`), icons in `public/app`, and the service worker `public/sw.js`. The network always comes first, so a new version is seen at once. Without a connection, the last 80 public pages and 20 PDFs that a reader opened still open, and other addresses show `/offline`. The server decides what may be kept (`mayKeep` in `src/lib/front.ts`, header `x-offline`): never a page of someone who is signed in, and never a manuscript or review. To switch the service worker off, publish a `sw.js` that calls `self.registration.unregister()`.

## Submission and review

- **Submission** has five steps and starts with the file. The author's browser reads a DOCX or PDF file (`public/autofill.js`) and fills in the title, abstract, keywords, references and statements that are still empty. Authors are not guessed, and DOC files cannot be read.
- **Affiliations** can be found in the [Research Organization Registry](https://ror.org). The ROR ID goes into the article page, JATS and Crossref files.
- **Kind of review**: choose the usual one under *Settings*, or another one for a single paper before its first reviewer is invited. When you change the usual one, also change the peer review policy page and the homepage labels.
- **Reviewers** (`/editor/reviewers`) shows interests, open and finished reviews, how often people answer and accept, and conflicts they stated. An invitation is refused when a conflict is likely (same institution, a stated conflict, an author of the paper), unless the editor ticks a box; the log keeps that.
- **Review form** (`/editor/review-form`) adds your own questions, for all sections or one.
- **ORCID credit** is a plugin. It needs ORCID membership (`npx wrangler secret put ORCID_CLIENT_ID` and `ORCID_CLIENT_SECRET`), an ISSN and the publisher's ROR ID. Register `https://<your address>/orcid/return` as the redirect address. The record shows the journal and the year, never the paper.
- **Activity log** (`/editor/log`, administrators) lists every change in the office and every step of a submission, and downloads as CSV. An administrator does not see entries about papers they wrote.

## Research integrity

An editor sees hints here, never verdicts. Authors and reviewers do not see any of it.

- **Integrity checks** (on the page of a submission): “Check the manuscript” reads a DOCX or PDF in the editor's browser (`public/integrity.js`). The manuscript goes to no other service. The page then shows
  - passages shared with other manuscripts that were checked before, and whether these are still open at the same time. Only samples of the text are kept (table `prints`)
  - signs of AI-written text: phrases a chatbot left behind, typical words, even sentence length. There is no score, because no program can tell who wrote a text
  - pictures that are the same, turned or mirrored, regions copied within a photograph, and editing programs named in the file. Smooth areas and cropped copies can be missed; natural repetition can be reported
  - signs of a paper mill, each with what it means and a harmless reason for it
  - reference lists that favour one author, journal or reviewer
- **Reviewers** (`/editor/reviewers`, then a name): what is unusual about an account, and how an editor confirmed who it is. Conflicts of interest appear when you invite someone.
- **Integrity cases** (`/editor/cases`): one confidential file for each concern, with steps, letters, evidence and a timeline that cannot be changed in the site. Evidence keeps its SHA-256 fingerprint, which is compared at every download. A case can be restricted, and kept from a person of the office; authors of the paper never see it, even as administrators. A submission with a case cannot be deleted.
- **Integrity report** (`/editor/integrity`, also in the publisher office): numbers for a year, without names. Kinds and ends of cases below three are shown as “fewer than 3”, and are left out when there were fewer than three cases in all. An administrator can publish a year for readers.

The steps are in `src/lib/cope.ts`, in the journal's own words, and link to the guidance of COPE. Following this guidance is not membership of COPE; do not claim membership or show its logo without it. Texts sent to other journals can only be found by a similarity service such as Crossref Similarity Check, which is not included.

## Production

An accepted article passes through copyediting, the author's check, typesetting, the author's proof approval, and only then can it join an issue. Give people the *Copyeditor* role under **People** and assign them on the submission page. Editors can also do each step themselves, repeat it or skip it.

### Issues

- **Cover:** a JPG, PNG or WebP picture of up to 1 MB, with a description for people who cannot see it. Without a picture, readers see a cover in the journal's own design. Covers are part of the backup
- **Publishing on a date:** the last step of *Publish this issue* publishes at once or on a date and time in Pakistan. The issue goes online with the first visit after that time. Until then the date can be changed or taken back. If an article is held back on the day, for example by an unpaid fee, nothing is published, the editor who set the date gets an email, and the office shows a card
- **Special issues:** give the issue a title, add guest editors and a last day for papers on its page. Authors find the call at `/calls` and choose the issue when they submit. Readers see the names of the guest editors
- **Guest editors** see the papers sent for their issue, invite and remind reviewers, and recommend a decision with a suggested letter. An editor of the journal decides. Guest editors cannot open the editorial office or their own papers
- **New issues by email:** readers sign up at `/alerts`, confirm their address, and get one email for each new issue, with a link to leave the list. An article added to an issue that is already out sends no email. The number of readers is under **Editorial office > Emails**. See `src/lib/alerts.ts`

## Logos

Under **Editorial office > Logos**, an administrator can upload a logo for the website header and one for emails (PNG or JPG, up to 100 KB each), and go back to the Association's own. The email logo travels inside every message, so a small file keeps emails light. The footer, the site icon and generated issue covers keep the logo from `public/brand.svg`. The code is in `src/routes/logos.tsx` and `src/lib/logos.ts`.

## Certificates for reviewers

Under **Editorial office > Certificates**, an administrator says who signs, and adds the logo, the signatures and the seal (PNG or JPG, up to 100 KB each). An editor then opens a submission and chooses *Certificate* next to a finished review. The reviewer gets an email with a link to a page that prints on one A4 sheet, or can be saved as a PDF. Only that reviewer and the editors can open it.

The manuscript's title is withheld unless an editor chooses to print it, which is possible only after the final decision. A certificate keeps the names and signatures it was issued with, and its number is never used again. The code is in `src/routes/certificates.tsx`, with `public/certificate.css`.

## The publisher

*Editorial office > Publisher* (`/publisher/office`, code in `src/routes/publisher.tsx` and `src/lib/documents.ts`) has three parts:

- **Progress:** the journal in numbers, this year and last. It can be printed for a meeting
- **Documents:** the publisher's registration, agreements and certificates. A document with a last valid day is announced by email to administrators and publishers in time, a week before, and after it has ended. *Renew* keeps the old version. A document can be for administrators only. Documents are part of the backup, and are never public
- **Details:** legal name, registration, office holders, memberships and policies. The application packs use them. Tick the box at the end to open the page `/publisher` to readers

Give office holders of the publisher the role **Publisher** under *People*. They read the three parts and nothing else: no page shows them who wrote or reviewed a paper, or the title of one that is not published. Only administrators change anything there.

## Indexing and checks

- **Homepage panel:** *Settings > Indexed and archived in* lists services that have accepted the journal, with a logo where `public/indexes.svg` has one. *Indexing in preparation* lists the others by name only, as not yet indexed. DOAJ and others do not allow their logo before acceptance
- **Editorial office > Indexing** shows how ready the journal is for Google Scholar, DOAJ, HEC category Y, Scopus and Web of Science. The rules are in `src/lib/readiness.ts`, with their sources and the date they were read; update both when the indexes change them
- **Application packs** (ISSN, Crossref, DOAJ, HEC, Scopus, Web of Science) list the steps, fill in the answers from the site, and ask editors for the rest once. The questions are in `src/lib/packs.ts`. The forms of the ISSN centre and Scopus could not be opened when this was written, so those two follow the published rules
- **ISSN:** a sample issue to print or save as PDF, and a check of the number against its public page on portal.issn.org, only when an editor asks
- **DOIs:** gives DOIs to older articles, shows why Crossref refused one in plain words, and asks doi.org where each DOI leads. The daily round looks at ten, each about once a month
- **Final PDFs** are compared with the details that Google Scholar reads, before an issue is published and under *Checks of the PDFs*. The editor's browser reads the file with [PDF.js](https://mozilla.github.io/pdf.js/) (`public/pdfjs`, Apache License 2.0); the site only compares. It is a hint and stops nothing
- **DOAJ:** the same page makes the XML file that DOAJ accepts for upload. It needs an ISSN
- **JATS:** every published article offers its record as JATS XML 1.1 (details, declarations, notices and references, not the full text)
- **Checks on a submission:** the page compares the file and title with other submissions, and the abstract with those that share an author, the file or a similar title. It also looks for missing years, repeats and broken DOIs in the references. *Look up with Crossref* also finds earlier publication of the same title, DOIs that do not exist or belong to another work, and retracted works. It sends only the title and the DOIs. This is not a similarity check of the full text, which needs a paid service such as iThenticate. Its score can be recorded for each round under *Integrity checks*, and one above the limit in **Settings** is marked

## Plugins

Administrators switch these on under **Editorial office > Plugins**.

| Plugin | What it needs |
|---|---|
| Crossref DOIs | Crossref membership and prefix, an ISSN, and two secrets: `npx wrangler secret put CROSSREF_USER` and `CROSSREF_PASSWORD`. Try it with *Use Crossref's test system* first. DOIs are assigned on publication, sent within minutes, and sent again when an article changes |
| Publication fee | An amount, and bank instructions or a payment link from a provider. Editors confirm each payment or waive it |
| Social profiles | On, with the Association's profiles |
| Related articles | On |
| Cloudflare Web Analytics | A site token |

To write one, add a file to `src/plugins` that follows `Plugin` in `types.ts`, and list it in `index.ts`. A plugin can add pages, panels, settings and scheduled work, and react when an article is accepted, published or changed. Plugins are part of the deployed code: Cloudflare Workers cannot install one from a browser, and OJS plugins (PHP) do not run here.

## Design

The look follows the brand file of the Pakistan Anthropological Association. Colours, type and spacing are set once, at the top of `public/site.css`.

- **Logo:** `public/brand.svg` holds the exact shapes, as the full horizontal logo and as the mark alone. Do not redraw or recolour them: black on light, white on black, and the water always river blue, except on a blue surface, where it is white. Leave clear space around the logo
- **Colours:** black, white and river blue `#00c3f2`. Blue is too light to read as text on white, so links use the darker `#006c8a`
- **Type:** Amatic SC, large, for short headings; Montserrat for everything else, including titles that authors write. The brand file names Gotham, which needs a paid web licence; Montserrat is the closest free typeface

## Emails

Every message is sent in the Association's design, with a plain-text copy. The logo travels inside the message, so nothing is loaded from a server and nobody is tracked. Under **Editorial office > Emails**, administrators can see each message, change its subject, text and button, send themselves an example, and restore the original. The original wording and the layout are in `src/lib/messages.ts`.

Each decision has its own email: accepted, revisions required, declined after review, and declined at initial screening (when no reviewer has finished a review). The editor's message and the reviewers' comments for the author are put into it, and the editor's name signs it. A revision has a due date, 30 days unless the editor chooses another. The journal's name, contact address and the publisher's registration in the letters come from the settings, so they are changed in one place.

## Languages

Readers, authors, reviewers and copyeditors can use the site in English or Urdu. Articles can be in either; Urdu articles also need an English title and abstract. Pages, announcements, issues, sections and the editorial board show their Urdu text when an editor has written one, and otherwise a machine translation of the English with a note. The editorial office and all email are in English.

## Work on it

- `npm run seed` fills a local database with fictional content and prints a password
- `npm run dev` starts the site at http://localhost:8787
- `npm test` runs the tests in the Workers runtime; `npm run typecheck` checks types

`src/routes` holds the pages by audience: `public`, `feeds` (OAI-PMH, RSS, sitemap), `account`, `workspace` (authors and reviewers), `production` (copyediting and proofs), `guests` (guest editors), `alerts` (readers) and `editor`. `migrations` holds the database schema; add a new numbered file for each change, name it in `src/lib/version.ts`, and never edit one that has been applied.

## Rules the code enforces

- Editors cannot open, decide on or publish a submission they wrote or sent
- Reviewers never see author names, the declarations, the cover note or the uploaded file name. Names in a manuscript's properties, comments and tracked changes are removed when it is uploaded, and a file that cannot be cleaned is refused. Names written in the text stay, so check each manuscript before inviting reviewers
- Authors see reviewers' comments only after a decision, and never see their names, confidential comments or attachments
- Unpublished files are served only to people with a role in that submission
- An article is published only after the author approves the proof, or an editor skips that step, and after any fee is paid or waived
- A guest editor can open only the papers sent for their own special issue, without those they wrote, and cannot make a decision
- A copyeditor can open only the accepted articles assigned to them
- A retracted article stays online, and its title begins with RETRACTED on the site, in citations, in OAI-PMH and at Crossref
- A DOI that is registered with Crossref cannot be changed

## Not included

Compared with Open Journal Systems, this site has no subscriptions, automatic confirmation of online payments, import from OJS, hand-written texts in languages beyond English and Urdu (others are translated by machine in the reader's browser), or PKP Preservation Network archiving (it accepts only OJS journals).
