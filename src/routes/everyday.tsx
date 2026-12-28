// What every screen of the editorial office shares: simple and advanced mode, the search, undo and the trash
import { PACK_NAMES, PACKS } from '../lib/packs'
import { Hono } from 'hono'
import { type App, type C, type Issue, type Status, type User, UserError } from '../types'
import { adminOnly, editorOnly, me } from '../lib/auth'
import { all, issueName, one, run } from '../lib/db'
import { id, readForm } from '../lib/form'
import { MESSAGES } from '../lib/messages'
import { purge, restoreItem, TRASH_DAYS, type TrashItem, type TrashKind } from '../lib/trash'
import { takeBack, undoList } from '../lib/undo'
import { PLUGINS } from '../plugins'
import { Office, screens } from '../views/office'
import { StatusTag, When } from '../views/ui'
import { SETTINGS } from './editor'

export const everyday = new Hono<App>()
for (const p of ['/editor/mode', '/editor/search', '/editor/undo/*', '/editor/trash', '/editor/trash/*']) everyday.use(p, editorOnly)

/** Back to the page a form was sent from, or to the first page of the office. */
const cameFrom = (c: C) => {
  try {
    const u = new URL(c.req.header('referer') ?? '')
    if (u.origin === new URL(c.req.url).origin && u.pathname.startsWith('/editor')) { u.searchParams.delete('ok'); u.searchParams.delete('undo'); return u.pathname + u.search }
  } catch { /* no page to return to */ }
  return '/editor'
}
everyday.post('/editor/mode', async (c) => {
  await run(c.env.DB, 'UPDATE users SET advanced = ? WHERE id = ?', (await readForm(c)).mode === 'advanced' ? 1 : 0, me(c).id)
  return c.redirect(cameFrom(c), 303)
})

// ---------- Search ----------
interface Place { name: string; where: string; link: string; words?: string }
/** Screens, settings, emails and plugins. Only what this person can open. */
const places = (c: C): Place[] => [
  ...screens(c).map((x) => ({ name: x.name, where: 'Screen', link: x.link })),
  { name: 'Integrity cases', where: 'Screen', link: '/editor/cases', words: 'cope ethics misconduct plagiarism complaint evidence' }, { name: 'Integrity report', where: 'Screen', link: '/editor/integrity', words: 'yearly annual ethics numbers' },
  { name: 'Reviewer database', where: 'Screen', link: '/editor/reviewers', words: 'interests workload response rate conflicts' }, { name: 'Questions for reviewers', where: 'Screen', link: '/editor/review-form', words: 'custom review form' },
  { name: 'Board', where: 'Screen', link: '/editor/stages', words: 'stages kanban drag' }, { name: 'New announcement', where: 'Screen', link: '/editor/announcements/new', words: 'news' }, { name: 'Announcement bar', where: 'Screen', link: '/editor/content#front', words: 'ticker scrolling marquee moving text header news' }, { name: 'Visit counter', where: 'Screen', link: '/editor/content#front', words: 'visitors footer statistics hits' }, { name: 'New letter', where: 'Screen', link: '/editor/letters/new' },
  ...PACKS.map((p) => ({ name: `${PACK_NAMES[p]} application pack`, where: 'Screen', link: `/editor/indexing/packs/${p}`, words: 'apply index membership' })), { name: 'DOIs of all articles', where: 'Screen', link: '/editor/indexing/dois', words: 'crossref backfill broken resolve' }, { name: 'Checks of the PDFs', where: 'Screen', link: '/editor/indexing/pdfs', words: 'google scholar' }, { name: 'Sample issue', where: 'Screen', link: '/editor/indexing/sample', words: 'issn' },
  { name: 'Issue covers', where: 'Screen', link: '/editor/issues', words: 'picture image' }, { name: 'Publish on a date', where: 'Screen', link: '/editor/issues', words: 'schedule scheduled planned time' }, { name: 'Special issues, guest editors and calls for papers', where: 'Screen', link: '/editor/issues' },
  { name: 'Practice journal', where: 'Screen', link: '/editor/practice', words: 'sample demo training' }, { name: 'Your profile and summary emails', where: 'Screen', link: '/profile', words: 'digest daily weekly password' }, { name: 'Two-step sign-in', where: 'Screen', link: '/profile/two-step', words: 'security code phone' },
  ...(me(c).is_admin ? [
    { name: 'Publisher details', where: 'Screen', link: '/publisher/office/details', words: 'legal name registration membership officers' }, { name: 'Publisher documents', where: 'Screen', link: '/publisher/office/documents', words: 'vault legal agreement certificate expiry renew' }, { name: 'Numbers for the publisher', where: 'Screen', link: '/publisher/office', words: 'report statistics board meeting' },
    { name: 'Activity log', where: 'Screen', link: '/editor/log', words: 'audit history actions export csv' },
    { name: 'Logos of the website and emails', where: 'Screen', link: '/editor/logos', words: 'header brand picture image upload' },
    { name: 'Certificates for reviewers', where: 'Screen', link: '/editor/certificates', words: 'signature seal reviewer thank recognition' },
    { name: 'Setup guide', where: 'Screen', link: '/editor/health/guide', words: 'start launch checklist' },
    ...SETTINGS.map((x) => ({ name: x.label, where: 'Setting', link: `/editor/settings#f-${x.key}`, words: x.hint })),
    ...['Email mailbox', 'Backup', 'File storage', 'Export', 'Sections', 'Accept new submissions', 'Launch the journal', 'Sign in with Google', 'Waiting email'].map((name) => ({ name, where: 'Setting', link: '/editor/settings' })),
    ...PLUGINS.flatMap((p) => [{ name: p.name, where: 'Plugin', link: '/editor/plugins', words: p.description }, ...p.settings.map((x) => ({ name: x.label, where: `Plugin: ${p.name}`, link: '/editor/plugins', words: x.hint }))]),
    ...Object.entries(MESSAGES).map(([k, m]) => ({ name: m.name, where: 'Email wording', link: `/editor/emails/${k}`, words: m.subject })),
  ] : []),
]
const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`
everyday.get('/editor/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const u = me(c)
  const db = c.env.DB
  const number = /^#?(\d{1,15})$/.exec(q)?.[1]
  const doi = q.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '')
  const word = like(q)
  const [papers, people, issues, texts] = q ? await Promise.all([
    // Someone's own paper is listed by its title alone, and is never found through what only its editor may know
    all<{ id: number; title: string; status: Status; mine: number }>(db, `SELECT s.id, s.title, s.status, (s.submitter_id = ?1 OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?2)) AS mine FROM submissions s
      WHERE s.id = ?3 OR s.title LIKE ?4 ESCAPE '\\' OR s.title_alt LIKE ?4 ESCAPE '\\' OR s.keywords LIKE ?4 ESCAPE '\\' OR (s.doi <> '' AND s.doi = ?5) OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND (a.given_name || ' ' || a.family_name || ' ' || a.email || ' ' || a.affiliation) LIKE ?4 ESCAPE '\\') ORDER BY s.id = ?3 DESC, s.updated_at DESC LIMIT 30`, u.id, u.email, Number(number ?? 0), word, doi),
    u.is_admin ? all<User>(db, "SELECT * FROM users WHERE (given_name || ' ' || family_name || ' ' || email || ' ' || affiliation) LIKE ? ESCAPE '\\' ORDER BY family_name LIMIT 30", word) : [],
    all<Issue>(db, "SELECT * FROM issues WHERE title LIKE ?1 ESCAPE '\\' OR ('vol. ' || volume || ' no. ' || number || ' (' || year || ')') LIKE ?1 ESCAPE '\\' ORDER BY volume DESC, number DESC LIMIT 20", word),
    all<{ name: string; where: string; link: string }>(db, `SELECT title AS name, 'Page' AS "where", '/editor/pages/' || slug AS link FROM pages WHERE title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' UNION ALL SELECT title, 'Announcement', '/editor/announcements/' || id FROM announcements WHERE title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\' UNION ALL SELECT name, 'Letter', '/editor/letters/' || id FROM letters WHERE name LIKE ?1 ESCAPE '\\' LIMIT 30`, word),
  ]) : [[], [], [], []]
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const found = words.length ? places(c).filter((p) => words.every((w) => `${p.name} ${p.where} ${p.words ?? ''}`.toLowerCase().includes(w))).sort((a, b) => Number(!a.name.toLowerCase().includes(words[0]!)) - Number(!b.name.toLowerCase().includes(words[0]!))).slice(0, 20) : []
  const total = papers.length + people.length + issues.length + texts.length + found.length
  return c.html(<Office c={c} title="Search"><div class="page-head"><div><h1>Search</h1>{q && <p class="muted" role="status">{total ? `${total} ${total === 1 ? 'result' : 'results'} for "${q}"` : `Nothing was found for "${q}".`}</p>}</div></div>
    {!q && <p class="panel">Type a title, a submission number, an author, an issue, or the name of a setting.{!u.is_admin && ' Administrators also find people and settings.'}</p>}
    {papers.length > 0 && <section class="panel"><h2>Submissions</h2><ul class="entries bare">{papers.map((s) => <li>{s.mine ? <>{s.title} <small class="muted">You are an author.</small></> : <><a href={`/editor/submissions/${s.id}`}>{s.title}</a> <StatusTag status={s.status} /></>} <span class="muted">No. {s.id}</span></li>)}</ul></section>}
    {people.length > 0 && <section class="panel"><h2>People</h2><ul class="entries bare">{people.map((p) => <li><a href={`/editor/users/${p.id}`}>{p.given_name} {p.family_name}</a> <span class="muted">{p.email}</span></li>)}</ul></section>}
    {issues.length > 0 && <section class="panel"><h2>Issues</h2><ul class="entries bare">{issues.map((i) => <li><a href={`/editor/issues/${i.id}`}>{issueName(i)}{i.title && `: ${i.title}`}</a></li>)}</ul></section>}
    {texts.length > 0 && <section class="panel"><h2>Pages and texts</h2><ul class="entries bare">{texts.map((x) => <li><a href={x.link}>{x.name}</a> <span class="muted">{x.where}</span></li>)}</ul></section>}
    {found.length > 0 && <section class="panel"><h2>Screens and settings</h2><ul class="entries bare">{found.map((x) => <li><a href={x.link}>{x.name}</a> <span class="muted">{x.where}</span></li>)}</ul></section>}</Office>)
})

// ---------- Undo and trash ----------
/** SQL: the thing in the trash (t) is a paper that the person ?1 with the address ?2 sent or wrote. */
const OWN = `(t.kind = 'submission' AND (json_extract(t.data, '$.row.submitter_id') = ?1 OR EXISTS (SELECT 1 FROM json_each(t.data, '$.parts.authors') a WHERE json_extract(a.value, '$.email') = ?2)))`
const KINDS: Record<TrashKind, [string, (id: number) => string]> = { announcement: ['Announcement', (n) => `/editor/announcements/${n}`], letter: ['Letter', (n) => `/editor/letters/${n}`], issue: ['Issue', (n) => `/editor/issues/${n}`], document: ['Document', () => '/publisher/office/documents'], submission: ['Submission', (n) => `/editor/submissions/${n}`] }
everyday.post('/editor/undo/:id', async (c) => {
  const u = await takeBack(c, c.req.param('id'), (item) => restoreItem(c.env.DB, item))
  const to = u.submission_id ? `/editor/submissions/${u.submission_id}` : cameFrom(c)
  return c.redirect(`${to}${to.includes('?') ? '&' : '?'}ok=undone`, 303)
})
everyday.get('/editor/trash', async (c) => {
  const admin = !!me(c).is_admin
  const [undo, items] = await Promise.all([undoList(c), all<TrashItem & { mine: number }>(c.env.DB, `SELECT t.id, t.kind, t.item, t.name, t.deleted_at, ${OWN} AS mine, u.given_name || ' ' || u.family_name AS by FROM trash t LEFT JOIN users u ON u.id = t.user_id WHERE t.kind NOT IN ('submission', 'document') OR ?3 = 1 ORDER BY t.deleted_at DESC LIMIT 200`, me(c).id, me(c).email, admin ? 1 : 0)])
  return c.html(<Office c={c} title="Undo and trash"><div class="page-head"><h1>Undo and trash</h1></div>
    <section class="panel"><h2>Your latest changes</h2>{undo.length ? <ul class="lights bare">{undo.map((u) => <li><span class="mono muted">{u.created_at.slice(11, 16)} UTC</span><div><h3>{u.label}</h3></div><form method="post" action={`/editor/undo/${u.id}`}><button class="button quiet small">Undo<span class="sr">: {u.label}</span></button></form></li>)}</ul> : <p class="muted">Nothing to undo.</p>}
      <p class="muted">Changes can be undone for a day. A change that sends an email can be undone until the email leaves, ten minutes later. Publishing cannot be undone.</p></section>
    <section class="panel"><h2>Trash</h2>{items.length ? <ul class="lights bare">{items.map((x) => <li><span class="status">{KINDS[x.kind][0]}</span><div><h3 dir="auto">{x.name}</h3><p>Deleted by {x.by ?? 'someone'} on <When at={x.deleted_at} /></p></div>
      {x.mine ? <p class="muted">You are an author of this, so another administrator decides.</p> : <div class="row"><form method="post" action={`/editor/trash/${x.id}/restore`}><button class="button small">Restore<span class="sr">: {x.name}</span></button></form>{admin && <form method="post" action={`/editor/trash/${x.id}/delete`} data-confirm="Delete this for good? It cannot be restored afterwards."><button class="button danger small">Delete for good<span class="sr">: {x.name}</span></button></form>}</div>}</li>)}</ul> : <p class="muted">The trash is empty.</p>}{items.length === 200 && <p class="muted">Only the latest 200 are shown.</p>}
      <p class="muted">Everything here is deleted for good after {TRASH_DAYS} days, with its files.</p></section></Office>)
})
const itemOf = async (c: C) => {
  const x = await one<TrashItem & { mine: number }>(c.env.DB, `SELECT t.*, ${OWN} AS mine FROM trash t WHERE t.id = ?3`, me(c).id, me(c).email, id(c))
  if (!x || ((x.kind === 'submission' || x.kind === 'document') && !me(c).is_admin)) throw new UserError('This is no longer in the trash.', 404)
  if (x.mine) throw new UserError('You are an author of this submission, so another administrator must decide about it.', 403)
  return x
}
everyday.post('/editor/trash/:id/restore', async (c) => {
  const x = await itemOf(c)
  const back = await restoreItem(c.env.DB, x.id)
  return c.redirect(`${KINDS[back.kind][1](back.item)}?ok=restored`, 303)
})
everyday.post('/editor/trash/:id/delete', adminOnly, async (c) => {
  await purge(c.env, (await itemOf(c)).id)
  return c.redirect('/editor/trash?ok=purged', 303)
})
