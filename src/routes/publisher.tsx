// The publisher: its public page, its details, its documents, and the journal's progress in numbers.
// People with the publisher role read this. Nothing here may say who wrote, reviewed or edited a paper, or name a paper that is not published.
import { Hono } from 'hono'
import type { FC, PropsWithChildren } from 'hono/jsx'
import { type App, type C, type Issue, type Settings, UserError } from '../types'
import { adminOnly, me, publisherOnly } from '../lib/auth'
import { all, issueName, now, one } from '../lib/db'
import { asFile, type Doc, DOCUMENT_ACCEPT, DOCUMENT_KINDS, type DocumentKind, documentsFor, storeDocument, today, validity } from '../lib/documents'
import { sendFile } from '../lib/files'
import { email, id, integer, readForm, text, webUrl } from '../lib/form'
import { t } from '../lib/i18n'
import { readiness } from '../lib/readiness'
import { number } from '../lib/text'
import { discard } from '../lib/trash'
import { newUndo, type Step, undoable } from '../lib/undo'
import { Check, Field, Page, pageTitle, When } from '../views/ui'
import { Flow, Office } from '../views/office'
import { readership } from '../lib/metrics'
import { Readership } from './public'

export const publisher = new Hono<App>()
publisher.use('/publisher/office', publisherOnly)
publisher.use('/publisher/office/*', publisherOnly)

/** Lines such as "Name | something", where the second part is optional. */
const lines = (s = '') => s.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]) as [string, string?][]

// ---------- For readers ----------
publisher.get('/publisher', (c) => {
  const s = c.get('settings')
  const open = s.publisher_page === '1'
  if (!open && !c.get('user')?.is_admin) throw new UserError('This page was not found.', 404)
  const rows = ([['Legal name', s.publisher_legal || s.publisher], ['Type of organization', s.publisher_kind], ['Founded', s.publisher_founded], ['Registration', s.publisher_registration], ['Country of the publisher', s.publisher_country], ['Address', s.address], ['Telephone', s.phone], ['Journal desk', s.contact_email], ['General inquiries', s.publisher_email]] as const).filter(([, v]) => v)
  const Links: FC<{ items: [string, string?][] }> = ({ items }) => <ul>{items.map(([name, link]) => <li dir="auto">{link && /^https?:\/\//.test(link) ? <a href={link} rel="noopener noreferrer">{name}</a> : <>{name}{link && `, ${link}`}</>}</li>)}</ul>
  const officers = lines(s.publisher_officers), members = lines(s.publisher_memberships), policies = lines(s.publisher_policies)
  // t('Legal name') t('Type of organization') t('Founded') t('Registration') t('Country of the publisher') t('Address') t('Telephone') t('Journal desk') t('General inquiries')
  return c.html(<Page c={c} title={t('About the publisher')} description={s.publisher_about || s.publisher}><article class="panel"><h1>{s.publisher}{s.publisher_short && ` (${s.publisher_short})`}</h1>{!open && <p class="warning">{t('Only administrators see this page until it is opened to readers.')}</p>}
    {s.publisher_about && <p class="keep prose" dir="auto">{s.publisher_about}</p>}
    <dl class="facts prose">{rows.map(([k, v]) => <div><dt>{t(k)}</dt><dd class="keep" dir="auto">{v}</dd></div>)}{s.publisher_url && <div><dt>{t('Website')}</dt><dd><a href={s.publisher_url}>{s.publisher_url.replace(/^https?:\/\/|\/$/g, '')}</a></dd></div>}</dl>
    {officers.length > 0 && <><h2>{t('Office holders')}</h2><ul class="entries bare">{officers.map(([name, role]) => <li><strong dir="auto">{name}</strong>{role && <p class="muted" dir="auto">{role}</p>}</li>)}</ul></>}
    {members.length > 0 && <><h2>{t('Memberships')}</h2><Links items={members} /></>}
    {policies.length > 0 && <><h2>{t('Policies of the publisher')}</h2><Links items={policies} /></>}
    {c.get('pages').length > 0 && <><h2>{t('Policies of the journal')}</h2><ul>{c.get('pages').map((p) => <li><a href={`/p/${p.slug}`}>{pageTitle(p)}</a></li>)}</ul></>}</article></Page>)
})

// ---------- The publisher's office ----------
export const Frame: FC<PropsWithChildren<{ c: C; title: string }>> = ({ c, title, children }) => {
  const u = me(c)
  const tabs = [['/publisher/office', 'Progress'], ['/publisher/office/documents', 'Documents'], ['/publisher/office/details', 'Details'], ['/publisher/office/integrity', 'Integrity report']] as const
  const body = <><nav class="tabs" aria-label="Publisher">{tabs.map(([link, name]) => <a href={link} aria-current={(link === '/publisher/office' ? c.req.path === link : c.req.path.startsWith(link)) ? 'page' : undefined}>{name}</a>)}</nav>{children}</>
  // Only people of the editorial office have its search and tabs
  return u.is_admin || u.is_editor ? <Office c={c} title={title}>{body}</Office> : <Page c={c} title={title}>{body}</Page>
}

interface Year { received: number; accepted: number; declined: number; days: number | null; reviews: number; published: number; views: number; downloads: number }
const yearOf = (db: D1Database, year: number) => one<Year>(db, `SELECT
  (SELECT COUNT(*) FROM submissions WHERE submitted_at >= ?1 AND submitted_at < ?2) AS received,
  (SELECT COUNT(DISTINCT submission_id) FROM decisions WHERE decision = 'accept' AND created_at >= ?1 AND created_at < ?2) AS accepted,
  (SELECT COUNT(DISTINCT submission_id) FROM decisions WHERE decision = 'decline' AND created_at >= ?1 AND created_at < ?2) AS declined,
  (SELECT AVG(julianday(f.first) - julianday(s.submitted_at)) FROM (SELECT submission_id, MIN(created_at) AS first FROM decisions GROUP BY submission_id) f JOIN submissions s ON s.id = f.submission_id WHERE f.first >= ?1 AND f.first < ?2) AS days,
  (SELECT COUNT(*) FROM reviews WHERE status = 'completed' AND completed_at >= ?1 AND completed_at < ?2) AS reviews,
  (SELECT COUNT(*) FROM submissions WHERE status = 'published' AND published_at >= ?1 AND published_at < ?2) AS published,
  (SELECT COALESCE(SUM(views), 0) FROM usage_daily WHERE day >= ?1 AND day < ?2) AS views, (SELECT COALESCE(SUM(downloads), 0) FROM usage_daily WHERE day >= ?1 AND day < ?2) AS downloads`, `${year}-01-01`, `${year + 1}-01-01`)

publisher.get('/publisher/office', async (c) => {
  const db = c.env.DB
  const year = Number(today().slice(0, 4))
  const [current, before, open, issues, { cards }, documents, months] = await Promise.all([
    yearOf(db, year), yearOf(db, year - 1),
    one<{ fresh: number; review: number; revisions: number; production: number; late: number; without: number; broken: number }>(db, `SELECT
      (SELECT COUNT(*) FROM submissions WHERE status = 'submitted') AS fresh, (SELECT COUNT(*) FROM submissions WHERE status = 'in_review') AS review, (SELECT COUNT(*) FROM submissions WHERE status = 'revisions') AS revisions,
      (SELECT COUNT(*) FROM submissions WHERE status IN ('accepted', 'scheduled')) AS production, (SELECT COUNT(*) FROM reviews WHERE status IN ('invited', 'accepted') AND due_at < ?) AS late,
      (SELECT COUNT(*) FROM submissions WHERE status = 'published' AND doi = '') AS without, (SELECT COUNT(*) FROM doi_checks k JOIN submissions s ON s.id = k.submission_id AND s.doi = k.doi WHERE k.state IN ('missing', 'elsewhere') AND s.status = 'published') AS broken`, now()),
    all<Issue>(db, 'SELECT * FROM issues WHERE published_at IS NOT NULL OR publish_at IS NOT NULL ORDER BY published_at IS NOT NULL, volume DESC, number DESC LIMIT 4'),
    readiness(db, c.get('settings')), documentsFor(db, !!me(c).is_admin), readership(db),
  ])
  const ending = documents.filter((d) => d.current && ['bad', 'act'].includes(validity(d)[0]))
  const rate = (y: Year) => (y.accepted + y.declined ? `${Math.round((100 * y.accepted) / (y.accepted + y.declined))}%` : 'None yet')
  const rows: [string, (y: Year) => string][] = [['Submissions received', (y) => number(y.received)], ['Papers accepted', (y) => number(y.accepted)], ['Papers declined', (y) => number(y.declined)], ['Share accepted', rate],
    ['Days to the first decision', (y) => (y.days === null ? 'None yet' : String(Math.max(0, Math.round(y.days))))], ['Reviews completed', (y) => number(y.reviews)], ['Articles published', (y) => number(y.published)], ['Article views', (y) => number(y.views)], ['PDF downloads', (y) => number(y.downloads)]]
  const o = open!
  const watch: [string, number, string][] = [['Overdue reviews', o.late, 'bad'], ['Published without a DOI', o.without, 'act'], ['DOIs that do not lead to their article', o.broken, 'bad'], ['Documents to renew', ending.length, 'act']]
  // Four numbers say how the journal is doing. The table has the rest
  const tiles: [string, (y: Year) => string][] = [rows[0]!, rows[6]!, rows[4]!, rows[7]!]
  return c.html(<Frame c={c} title="Progress"><div class="page-head"><div><h1>Progress</h1><p class="muted">{c.get('settings').name} in numbers, on <When at={now()} />. Who writes and reviews stays confidential, so no names are shown.</p></div><button type="button" class="button quiet no-print" data-print>Print</button></div>
    {ending.length > 0 && <p class="warning">{ending.length === 1 ? 'One document has' : `${ending.length} documents have`} to be renewed. <a href="/publisher/office/documents">See the documents</a></p>}
    <dl class="tiles of-4">{tiles.map(([name, f]) => <div><dt>{name}<br /><small>{before!.received + before!.published ? `${f(before!)} in ${year - 1}` : `in ${year}`}</small></dt><dd>{f(current!)}</dd></div>)}</dl>
    <section class="area" aria-labelledby="flow"><h2 id="flow">Where the papers are</h2><Flow label="Papers by stage" items={[{ name: 'New', n: o.fresh }, { name: 'In review', n: o.review }, { name: 'With the author', n: o.revisions }, { name: 'In production', n: o.production }]} /></section>
    <div class="halves"><section class="panel"><h2>Worth watching</h2><dl class="facts">{watch.map(([name, n, light]) => <div><dt>{name}</dt><dd>{n ? <span class={`status ${light}`}>{n}</span> : n}</dd></div>)}</dl></section>
    <section class="panel"><h2>Issues</h2>{issues.length ? <ul class="entries bare">{issues.map((i) => <li class="row"><strong>{issueName(i)}</strong><span class="muted">{i.published_at ? <>Published on <When at={i.published_at} /></> : <>Planned for <When at={i.publish_at!} /></>}</span></li>)}</ul> : <p class="muted">No issue is published or planned yet.</p>}</section></div>
    {months && <Readership months={months} />}
    <section class="panel"><h2>This year and last year</h2><div class="scroll" tabindex={0} role="region" aria-label="This year and last year"><table><thead><tr><th scope="col">Measure</th><th scope="col">{year}</th><th scope="col">{year - 1}</th></tr></thead><tbody>{rows.map(([name, f]) => <tr><th scope="row">{name}</th><td class="mono">{f(current!)}</td><td class="mono">{f(before!)}</td></tr>)}</tbody></table></div></section>
    <section class="panel"><h2>Ready for indexing</h2><ul class="entries bare">{cards.map((card) => { const checked = card.criteria.filter((x) => x.state !== 'ask'), met = checked.filter((x) => x.state === 'yes').length; return <li><p id={`p-${card.id}`}><strong>{card.name}</strong>: {met} of {checked.length} checks are met</p><progress value={met} max={checked.length} aria-labelledby={`p-${card.id}`}></progress></li> })}</ul></section></Frame>)
})

// ---------- Details ----------
const listed = (label: string) => (v: string) => { for (const [name, , extra] of v.split('\n').filter((l) => l.trim()).map((l) => l.split('|'))) if (!name?.trim() || extra !== undefined) throw new UserError(`${label}: write one on each line, as in the example.`); return v }
/** Kept with the settings. Name, website, address and telephone are journal settings already, and are changed there. */
const DETAILS: { key: string; label: string; hint?: string; rows?: number; max?: number; check?: (v: string) => string }[] = [
  { key: 'publisher_short', label: 'Abbreviation', max: 20, hint: 'Shown in brackets after the name.' },
  { key: 'publisher_legal', label: 'Legal name', hint: 'Exactly as on the registration certificate.' }, { key: 'publisher_kind', label: 'Type of organization', hint: 'For example: registered non-profit society' },
  { key: 'publisher_founded', label: 'Founded', max: 4, hint: 'The year.', check: (v) => (v ? String(integer(v, 'Founded', 1800, new Date().getUTCFullYear())) : '') },
  { key: 'publisher_registration', label: 'Registration', rows: 2, hint: 'Under which law, with which office, and the number.' }, { key: 'publisher_country', label: 'Country', hint: 'Where it is registered and works.' },
  { key: 'publisher_email', label: 'Email for general inquiries', hint: 'Shown in the footer, next to the journal’s own address.', check: (v) => (v ? email(v) : '') }, { key: 'publisher_about', label: 'About the publisher', rows: 5, max: 3000 },
  { key: 'publisher_officers', label: 'Office holders', rows: 4, max: 3000, hint: 'One per line: Name | Office. Ask them first, because readers can see it.', check: listed('Office holders') },
  { key: 'publisher_memberships', label: 'Memberships', rows: 3, max: 3000, hint: 'One per line: Organization | https://address. Only what is in force today.', check: listed('Memberships') },
  { key: 'publisher_policies', label: 'Policies of the publisher', rows: 3, max: 3000, hint: 'One per line: Name | https://address. The policies of the journal are added by themselves.', check: (v) => { listed('Policies of the publisher')(v); for (const [, link] of lines(v)) webUrl(link ?? ''); return v } },
]
publisher.get('/publisher/office/details', (c) => {
  const s = c.get('settings')
  const admin = !!me(c).is_admin
  const fixed = ([['Name', s.publisher], ['Website', s.publisher_url], ['Address', s.address], ['Telephone', s.phone], ['Journal desk', s.contact_email]] as const)
  return c.html(<Frame c={c} title="Publisher details"><div class="page-head"><div><h1>Publisher details</h1><p class="muted">{s.publisher_page === '1' ? <>Readers see them on the page <a href="/publisher">About the publisher</a>.</> : 'Readers do not see them yet.'}</p></div></div>
    <section class="panel"><h2>From the settings</h2><dl class="facts prose">{fixed.map(([k, v]) => <div><dt>{k}</dt><dd class="keep">{v || 'Missing'}</dd></div>)}</dl>{admin && <p><a href="/editor/settings#f-publisher">Change them in Settings</a></p>}</section>
    {admin ? <form method="post" class="panel fields"><h2>Details</h2>{DETAILS.map((d) => <Field label={d.label} name={d.key} value={s[d.key]} rows={d.rows} max={d.max ?? 500} hint={d.hint} optional />)}<Check name="publisher_page" checked={s.publisher_page === '1'} label="Show these details to readers, on the page About the publisher" /><div class="row"><button class="button">Save</button><a class="button quiet" href="/publisher">See the page</a></div></form>
      : <section class="panel"><h2>Details</h2><dl class="facts prose">{DETAILS.map((d) => <div><dt>{d.label}</dt><dd class="keep">{s[d.key] || 'Missing'}</dd></div>)}</dl><p class="muted">Administrators can change them.</p></section>}</Frame>)
})
publisher.post('/publisher/office/details', adminOnly, async (c) => {
  const f = await readForm(c)
  const old: Settings = c.get('settings')
  const next = [...DETAILS.map((d) => { const v = text(f, d.key, d.label, { max: d.max ?? 500, optional: true }); return [d.key, d.check ? d.check(v) : v] as const }), ['publisher_page', f.publisher_page === '1' ? '1' : '0'] as const]
  const undo = newUndo()
  const changed = next.filter(([k, v]) => old[k] !== undefined && old[k] !== v)
  await c.env.DB.batch([...next.map(([k, v]) => c.env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').bind(k, v)),
    ...(changed.length ? [undoable(c, undo, 'Publisher details', changed.map(([key, value]): Step => ({ do: 'set', table: 'settings', where: { key, value }, values: { value: old[key]! } })))] : [])])
  return c.redirect(`/publisher/office/details?ok=saved${changed.length ? `&undo=${undo}` : ''}`, 303)
})

// ---------- Documents ----------
const docOf = async (c: C) => {
  const d = await one<Doc>(c.env.DB, 'SELECT * FROM documents WHERE id = ? AND (admin_only = 0 OR ? = 1)', id(c), me(c).is_admin ? 1 : 0)
  if (!d) throw new UserError('This document was not found.', 404)
  return d
}
const date = (v: string, label: string) => { if (v && (!/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v)) throw new UserError(`${label}: please choose a date.`); return v }
async function readDocument(c: C) {
  const f = await readForm(c)
  const kind = text(f, 'kind', 'Type')
  if (!Object.hasOwn(DOCUMENT_KINDS, kind)) throw new UserError('Please choose a type.')
  const d = { title: text(f, 'title', 'Name', { max: 200 }), kind: kind as DocumentKind, note: text(f, 'note', 'Note', { max: 2000, optional: true }), issued_on: date(text(f, 'issued_on', 'Issued on', { optional: true }), 'Issued on'), expires_on: date(text(f, 'expires_on', 'Valid until', { optional: true }), 'Valid until'), remind_days: integer(text(f, 'remind_days', 'Remind before'), 'Remind before', 1, 365), admin_only: f.admin_only === '1' ? 1 : 0 }
  if (d.issued_on && d.expires_on && d.expires_on < d.issued_on) throw new UserError('The last valid day is before the day of issue.')
  return { f, d }
}
const DocumentFields: FC<{ d?: Partial<Doc>; file?: string }> = ({ d, file }) => <>
  <div class="pair"><Field label="Name" name="title" value={d?.title} max={200} hint="For example: Registration certificate" /><Field label="Type" name="kind" value={d?.kind ?? ''} options={[['', 'Choose…'], ...Object.entries(DOCUMENT_KINDS)]} /></div>
  <div class="pair"><Field label="Issued on" name="issued_on" type="date" value={d?.issued_on} optional /><Field label="Valid until" name="expires_on" type="date" value={d?.expires_on} optional hint="The last valid day. Leave empty if it does not end." /></div>
  <Field label="Remind this many days before the end" name="remind_days" type="number" min={1} max={365} value={String(d?.remind_days ?? 60)} /><Field label="Note" name="note" value={d?.note} rows={3} max={2000} optional hint="For example: the number, who holds the original, how to renew it." />
  {file && <Field label={file} name="file" type="file" accept={DOCUMENT_ACCEPT} />}<Check name="admin_only" checked={!!d?.admin_only} label="Only administrators can see it" /></>

const DocumentLine: FC<{ d: Doc; earlier: Doc[]; admin: boolean }> = ({ d, earlier, admin }) => { const [light, words] = validity(d); return <li><span class={`status ${light}`}>{words}</span><div><h3 dir="auto"><a class="title-link" href={`/publisher/office/documents/${d.id}/file`}>{d.title}</a></h3>
  <p>{DOCUMENT_KINDS[d.kind]}{d.issued_on && <>, issued on <When at={d.issued_on} /></>}{d.expires_on && <>, valid until <When at={d.expires_on} /></>}{!!d.admin_only && ', administrators only'}</p>{d.note && <p class="keep" dir="auto">{d.note}</p>}
  {earlier.length > 0 && <details><summary>Earlier versions<span class="sr"> of {d.title}</span></summary><ul>{earlier.map((e) => <li><a href={`/publisher/office/documents/${e.id}/file`}>{e.name}</a>{e.expires_on && <>, valid until <When at={e.expires_on} /></>}</li>)}</ul></details>}</div>
  {admin ? <div class="row"><a class="button quiet small" href={`/publisher/office/documents/${d.id}/renew`}>Renew<span class="sr">: {d.title}</span></a><a class="button quiet small" href={`/publisher/office/documents/${d.id}`}>Change<span class="sr">: {d.title}</span></a></div> : <span></span>}</li> }
publisher.get('/publisher/office/documents', async (c) => {
  const admin = !!me(c).is_admin
  const documents = await documentsFor(c.env.DB, admin)
  const before = (d: Doc): Doc[] => { const e = documents.find((x) => x.id === d.replaces); return e ? [e, ...before(e)] : [] }
  const shown = documents.filter((d) => d.current)
  return c.html(<Frame c={c} title="Documents"><div class="page-head"><div><h1>Documents</h1><p class="muted">Papers of the publisher. Readers, authors, reviewers and editors cannot open them.</p></div>{admin && shown.length > 3 && <a class="button" href="#add">Add a document</a>}</div>
    <section class="panel">{shown.length ? <ul class="lights bare">{shown.map((d) => <DocumentLine d={d} earlier={before(d)} admin={admin} />)}</ul> : <p class="muted">No document is stored yet.{admin && ' Good ones to begin with: the registration certificate, the ISSN letter and signed agreements.'}</p>}</section>
    {admin && <form method="post" id="add" enctype="multipart/form-data" class="panel fields"><h2>Add a document</h2><DocumentFields file="File" /><p class="muted">Do not store passwords or copies of identity cards here. Files are also copied to the journal’s private Google Drive folder if the backup is on.</p><div><button class="button">Store the document</button></div></form>}</Frame>)
})
const insert = async (c: C, d: Awaited<ReturnType<typeof readDocument>>['d'], file: unknown, replaces: number | null) => {
  const kept = await storeDocument(c, file)
  const row = { ...d, ...kept, replaces, uploaded_by: me(c).id, created_at: now() }
  try {
    await c.env.DB.prepare(`INSERT INTO documents (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).bind(...Object.values(row)).run()
  } catch (e) { await c.env.FILES.delete(kept.r2_key); throw e }
}
publisher.post('/publisher/office/documents', adminOnly, async (c) => {
  const { f, d } = await readDocument(c)
  await insert(c, d, f.file, null)
  return c.redirect('/publisher/office/documents?ok=document', 303)
})
publisher.get('/publisher/office/documents/:id/file', async (c) => sendFile(c, asFile(await docOf(c))))
const Crumbs = () => <nav class="crumbs" aria-label="Breadcrumb"><a href="/publisher/office/documents">Documents</a></nav>
publisher.get('/publisher/office/documents/:id', adminOnly, async (c) => {
  const d = await docOf(c)
  return c.html(<Frame c={c} title={d.title}><Crumbs /><div class="page-head"><h1 dir="auto">{d.title}</h1></div>
    <form method="post" class="panel fields"><h2>Details</h2><DocumentFields d={d} /><p class="muted">The file is {d.name}. To put a newer one in its place, use <a href={`/publisher/office/documents/${d.id}/renew`}>Renew</a>.</p><div><button class="button">Save</button></div></form>
    <form method="post" action={`/publisher/office/documents/${d.id}/delete`} class="panel" data-confirm="Move this document to the trash? It can be restored for 30 days."><button class="button danger">Delete</button></form></Frame>)
})
publisher.post('/publisher/office/documents/:id', adminOnly, async (c) => {
  const old = await docOf(c)
  const { d } = await readDocument(c)
  // With another end, the reminders begin again
  const next = { ...d, reminded: d.expires_on === old.expires_on && d.remind_days === old.remind_days ? old.reminded : 0 }
  const keys = Object.keys(next) as (keyof typeof next)[]
  const undo = newUndo()
  await c.env.DB.batch([c.env.DB.prepare(`UPDATE documents SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => next[k]), old.id),
    undoable(c, undo, `Document: ${old.title}`, [{ do: 'set', table: 'documents', where: { id: old.id, title: next.title, expires_on: next.expires_on, note: next.note }, values: Object.fromEntries(keys.map((k) => [k, old[k]])) }])])
  return c.redirect(`/publisher/office/documents?ok=saved&undo=${undo}`, 303)
})
publisher.get('/publisher/office/documents/:id/renew', adminOnly, async (c) => {
  const d = await docOf(c)
  return c.html(<Frame c={c} title={`Renew: ${d.title}`}><Crumbs /><div class="page-head"><div><h1 dir="auto">Renew: {d.title}</h1><p class="muted">The new version takes the place of the old one, which stays available under it.</p></div></div>
    <form method="post" enctype="multipart/form-data" class="panel fields"><DocumentFields d={{ ...d, issued_on: '', expires_on: '' }} file="New file" /><div><button class="button">Store the new version</button></div></form></Frame>)
})
publisher.post('/publisher/office/documents/:id/renew', adminOnly, async (c) => {
  const old = await docOf(c)
  if (await one(c.env.DB, 'SELECT 1 FROM documents WHERE replaces = ?', old.id)) throw new UserError('This document has a newer version already. Renew that one.', 409)
  const { f, d } = await readDocument(c)
  await insert(c, d, f.file, old.id)
  return c.redirect('/publisher/office/documents?ok=document', 303)
})
publisher.post('/publisher/office/documents/:id/delete', adminOnly, async (c) => {
  const d = await docOf(c)
  return c.redirect(`/publisher/office/documents?ok=trashed&undo=${await discard(c, 'document', d.id, d.title)}`, 303)
})
