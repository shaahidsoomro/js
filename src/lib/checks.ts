import { day } from './text'
import type { Env, Settings } from '../types'
import { active } from '../plugins'
import { inDays, now, one } from './db'
import { LATEST } from './version'
import type { Mailbox } from './gmail'

/** One thing to do before launch. */
export interface Step { name: string; why: string; done: boolean; link: string; action: string; /** Only a person can say that it is done. */ confirm?: 'policies' | 'urdu'; optional?: boolean }
/** One line of the health panel. */
export interface Health { name: string; state: 'good' | 'act' | 'bad'; text: string; link?: string; action?: string }

interface Facts {
  pack_facts: number; admins: number; open_admins: number; editors: number; reviewers: number; copyeditors: number; board: number; archiving: number
  migration: string | null; files: number; copied: number; bytes: number; waiting: number; stuck: number; oldest: string | null; doi_failed: number; doi_waiting: number; no_doi: number; overdue: number; old_copies: number
}

const facts = (db: D1Database) => one<Facts>(db, `SELECT
  (SELECT COUNT(*) FROM users WHERE is_admin = 1 AND disabled = 0) AS admins, (SELECT COUNT(*) FROM users WHERE is_admin = 1 AND disabled = 0 AND totp_on = 0) AS open_admins,
  (SELECT COUNT(*) FROM users WHERE is_editor = 1 AND disabled = 0) AS editors, (SELECT COUNT(*) FROM users WHERE is_reviewer = 1 AND disabled = 0) AS reviewers, (SELECT COUNT(*) FROM users WHERE is_copyeditor = 1 AND disabled = 0) AS copyeditors,
  (SELECT COUNT(*) FROM board) AS board, (SELECT MAX(name) FROM d1_migrations) AS migration, (SELECT COUNT(*) FROM pages WHERE slug = 'archiving' AND published = 1) AS archiving,
  (SELECT COUNT(*) FROM files) + (SELECT COUNT(*) FROM documents) + (SELECT COUNT(*) FROM issues WHERE cover_key <> '') AS files, (SELECT COUNT(*) FROM files WHERE backup_id <> '') + (SELECT COUNT(*) FROM documents WHERE backup_id <> '') + (SELECT COUNT(*) FROM issues WHERE cover_copy <> '') AS copied, (SELECT COALESCE(SUM(size), 0) FROM files) + (SELECT COALESCE(SUM(size), 0) FROM documents) + (SELECT COALESCE(SUM(cover_size), 0) FROM issues) AS bytes,
  (SELECT COUNT(*) FROM outbox WHERE sent_at IS NULL AND digest = '') AS waiting, (SELECT COUNT(*) FROM outbox WHERE sent_at IS NULL AND attempts >= 6) AS stuck, (SELECT MIN(created_at) FROM outbox WHERE sent_at IS NULL AND digest = '' AND template <> 'alert') AS oldest,
  (SELECT COUNT(*) FROM pack_facts) AS pack_facts, (SELECT COUNT(*) FROM doi_deposits WHERE status = 'failed') AS doi_failed, (SELECT COUNT(*) FROM doi_deposits WHERE status = 'queued') AS doi_waiting, (SELECT COUNT(*) FROM submissions WHERE status = 'published' AND doi = '') AS no_doi,
  (SELECT COUNT(*) FROM reviews WHERE status IN ('invited', 'accepted') AND due_at < ?) AS overdue, (SELECT COUNT(*) FROM old_copies) AS old_copies`, now())

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export async function inspect(env: Env, s: Settings, box: Mailbox | null): Promise<{ steps: Step[]; health: Health[] }> {
  const f = (await facts(env.DB))!
  const crossref = active(s).find((p) => p.id === 'crossref')
  const crossrefProblems = crossref?.problems?.(env, s) ?? []
  const issn = !!(s.issn_online || s.issn_print)

  const steps: Step[] = [
    { name: 'Protect every administrator account', why: 'Two-step sign-in keeps a stolen password from opening the journal.', done: f.open_admins === 0, link: '/profile/two-step', action: 'Turn it on for you' },
    { name: 'Connect the mailbox', why: 'Without it no invitation, decision or reminder is sent.', done: !!box, link: '/editor/settings', action: 'Open Settings' },
    { name: 'Turn on the backup', why: 'Copies files and the database to Google Drive.', done: !!box?.backup, link: '/editor/settings', action: 'Open Settings' },
    { name: 'Give a contact address', why: 'Readers and indexes look for it, and replies to journal email go there.', done: !!s.contact_email && !!s.site_url, link: '/editor/settings', action: 'Open Settings' },
    { name: 'Read and confirm the policies', why: 'Word counts, issue months, the similarity limit, time to a decision and time to appeal must be what the journal really does.', done: !!s.checked_policies, link: '/editor/content', action: 'Open the pages', confirm: 'policies' },
    { name: 'List the editorial board', why: 'Indexes such as DOAJ check names and affiliations.', done: f.board > 0, link: '/editor/content', action: 'Add members' },
    { name: 'Have a second editor', why: 'Nobody can handle a paper they wrote, so one editor is not enough.', done: f.editors > 1, link: '/editor/users', action: 'Add a person' },
    { name: 'Have at least two reviewers', why: 'The peer review policy promises two reviews. Editors can also invite new people by email.', done: f.reviewers > 1, link: '/editor/users', action: 'Add a person', optional: true },
    { name: 'Have a copyeditor', why: 'Editors can do this work too.', done: f.copyeditors > 0, link: '/editor/users', action: 'Add a person', optional: true },
    { name: 'Publish the archiving policy', why: 'It says who keeps the articles if this site ever closes. Indexes ask for it.', done: f.archiving > 0, link: '/editor/pages/archiving', action: 'Complete the page' },
    { name: 'Have the Urdu text checked', why: 'A fluent reader should go through the Urdu pages and buttons.', done: !!s.checked_urdu, link: '/?lang=ur', action: 'See the site in Urdu', confirm: 'urdu' },
    { name: 'Describe the publisher', why: 'Its legal name and registration appear in every application, and readers see who stands behind the journal.', done: !!s.publisher_legal && !!s.publisher_registration, link: '/publisher/office/details', action: 'Fill in the details', optional: true },
    { name: 'Collect what indexes ask for', why: 'Ten minutes now save a rejection later. Each index has a pack that shows which answers are missing.', done: f.pack_facts > 5, link: '/editor/indexing/packs/doaj', action: 'Open the DOAJ pack', optional: true },
    { name: 'Enter the ISSN', why: 'An online journal gets one after its first issue, which needs at least five articles. The pack has the steps and the answers.', done: issn, link: '/editor/indexing/packs/issn', action: 'Open the ISSN pack', optional: true },
    { name: 'Register DOIs', why: 'Needs an ISSN and Crossref membership, which is free for publishers in Pakistan in 2026.', done: !!crossref && !crossrefProblems.length, link: '/editor/indexing/packs/crossref', action: 'Open the Crossref pack', optional: true },
    { name: 'Launch the journal', why: 'Lets search engines list the site. Do this last.', done: s.launched === '1', link: '/editor/settings', action: 'Open Settings' },
  ]

  const today = now().slice(0, 10)
  const age = (iso: string) => (Date.now() - Date.parse(iso)) / 86_400_000
  const settings = { link: '/editor/settings', action: 'Open Settings' }
  const health: Health[] = [
    !box ? { name: 'Email', state: 'bad', text: `No mailbox is connected. ${count(f.waiting, 'message is', 'messages are')} waiting.`, ...settings }
      : box.last_error ? { name: 'Email', state: 'bad', text: `Sending has stopped: ${box.last_error}`, ...settings }
        : f.stuck ? { name: 'Email', state: 'bad', text: `${count(f.stuck, 'message')} could not be delivered after six attempts.`, ...settings }
          : f.oldest && age(f.oldest) > 1 / 12 ? { name: 'Email', state: 'act', text: `${count(f.waiting, 'message has', 'messages have')} been waiting, the oldest for more than two hours.`, ...settings }
            : { name: 'Email', state: 'good', text: `Sending from ${env.MAIL_FROM}.` },
    !box?.backup ? { name: 'Backup of files', state: 'bad', text: `Off. Files exist only on this site.${f.old_copies ? ` ${count(f.old_copies, 'copy', 'copies')} of deleted files will be removed from Google Drive when it is on again.` : ''}`, ...settings }
      : box.backup_error ? { name: 'Backup of files', state: 'bad', text: box.backup_error, ...settings }
        : f.copied < f.files ? { name: 'Backup of files', state: 'act', text: `${f.copied} of ${count(f.files, 'file')} copied. The rest follow within minutes.` }
          : f.old_copies ? { name: 'Backup of files', state: 'act', text: `All files are copied. ${count(f.old_copies, 'copy', 'copies')} of deleted files still ${f.old_copies === 1 ? 'has' : 'have'} to be removed from Google Drive. The site tries it again each day.` }
          : { name: 'Backup of files', state: 'good', text: f.files ? `${count(f.files, 'file')}, all copied.` : 'On. There are no files yet.' },
    !box?.backup ? { name: 'Backup of the database', state: 'bad', text: 'Off. Cloudflare can take the database back 7 days, but there is no copy elsewhere.', ...settings }
      : box.data_error ? { name: 'Backup of the database', state: 'bad', text: box.data_error, ...settings }
        : !box.data_at || age(box.data_at) > 3 ? { name: 'Backup of the database', state: 'act', text: box.data_at ? `Last copied on ${day(box.data_at)}.` : 'Not copied yet.', ...settings }
          : { name: 'Backup of the database', state: 'good', text: `Last copied on ${day(box.data_at)}.` },
    f.open_admins ? { name: 'Security', state: 'bad', text: `${count(f.open_admins, 'administrator')} of ${f.admins} without two-step sign-in.`, link: '/editor/users', action: 'See who' }
      : env.SETUP_TOKEN ? { name: 'Security', state: 'act', text: 'The secret SETUP_TOKEN is still stored in Cloudflare. It is no longer needed; delete it there.' }
        : { name: 'Security', state: 'good', text: 'Every administrator uses two-step sign-in.' },
    (f.migration ?? '') < LATEST ? { name: 'Updates', state: 'bad', text: 'The site was updated, but its database was not. Whoever looks after the site should run "npm run db:migrate".' }
      : env.VERSION && age(env.VERSION.timestamp) > 365 ? { name: 'Updates', state: 'act', text: `The site was last updated on ${day(env.VERSION.timestamp)}. Ask whoever looks after it to update its parts once a year.` }
        : { name: 'Updates', state: 'good', text: env.VERSION?.timestamp ? `Up to date since ${day(env.VERSION.timestamp)}. Cloudflare keeps the servers updated.` : 'Up to date. Cloudflare keeps the servers updated.' },
    f.bytes > 950_000_000 ? { name: 'Storage', state: 'bad', text: `${Math.ceil(f.bytes / 1e6)} of 1,000 MB used. Uploads will fail soon.`, ...settings }
      : { name: 'Storage', state: f.bytes > 800_000_000 ? 'act' : 'good', text: `${Math.ceil(f.bytes / 1e6)} of 1,000 MB used.` },
    // One day's grace, because the work starts with the first visit of a day
    (s.last_daily ?? '') < inDays(-1).slice(0, 10) ? { name: 'Daily work', state: 'act', text: s.last_daily ? `Last done on ${s.last_daily}. Reminders are late.` : 'Not done yet. It starts with a visit to the site.' }
      : { name: 'Daily work', state: 'good', text: s.last_daily === today ? 'Reminders and clean-up are done for today.' : 'Done yesterday. Today it starts with the next visit.' },
    !crossref ? { name: 'DOIs', state: 'act', text: `DOI registration is off.${f.no_doi ? ` ${count(f.no_doi, 'published article has', 'published articles have')} no DOI.` : ''}`, link: '/editor/plugins', action: 'Open Plugins' }
      : f.doi_failed ? { name: 'DOIs', state: 'bad', text: `Crossref refused ${count(f.doi_failed, 'article')}. The list says why.`, link: '/editor/indexing/dois', action: 'See the DOIs' }
        : crossrefProblems.length ? { name: 'DOIs', state: 'act', text: crossrefProblems[0]!, link: '/editor/plugins', action: 'Open Plugins' }
          : { name: 'DOIs', state: 'good', text: f.doi_waiting ? `${f.doi_waiting} waiting to be registered.` : 'Nothing is waiting.' },
    s.launched !== '1' ? { name: 'Indexing', state: 'act', text: 'Hidden, because the journal is not launched.', ...settings }
      : !issn ? { name: 'Indexing', state: 'act', text: 'Search engines may list the site. Most indexes also need an ISSN.', ...settings }
        : { name: 'Indexing', state: 'good', text: 'Open to search engines and OAI-PMH harvesters.' },
    { name: 'Reviews', state: f.overdue ? 'act' : 'good', text: f.overdue ? `${count(f.overdue, 'review is', 'reviews are')} overdue.` : 'None is overdue.', ...(f.overdue && { link: '/editor', action: 'See them' }) },
  ]
  return { steps, health }
}
