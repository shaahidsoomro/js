// Issues: their details and contents, a preview, and the steps that lead to publishing one
import { Hono } from 'hono'
import type { FC, PropsWithChildren } from 'hono/jsx'
import { type App, type C, type FileRow, type GuestEditor, type Issue, type Submission, type User, UserError } from '../types'
import { guestEditors } from '../lib/access'
import { DAILY_ALERTS } from '../lib/alerts'
import { editorOnly, issueToken, me } from '../lib/auth'
import { COVER_ACCEPT, coverLink, dropCover, storeCover } from '../lib/covers'
import { all, articles, authorsOf, commit, inDays, issueName, logEvent, move, now, one, run } from '../lib/db'
import { sendFile } from '../lib/files'
import { email, id, integer, readForm, strings, text } from '../lib/form'
import { mail, nameOf } from '../lib/mail'
import { publishIssue } from '../lib/publish'
import { date, day, fromPakistan, inPakistan, moment } from '../lib/text'
import { discard } from '../lib/trash'
import { newUndo, undoable } from '../lib/undo'
import { active } from '../plugins'
import { Field, names, origin, StatusTag } from '../views/ui'
import { Office } from '../views/office'
import { articlePage, IssueView } from './public'

import { PdfChecks } from './identifiers'
export const issues = new Hono<App>()
issues.use('/editor/issues', editorOnly)
issues.use('/editor/issues/*', editorOnly)
issues.use('/editor/submissions/:id/preview', editorOnly)
issues.use('/editor/submissions/:id/preview/pdf', editorOnly)

const readIssue = async (c: C) => {
  const f = await readForm(c)
  return [integer(text(f, 'volume', 'Volume'), 'Volume', 1, 9999), integer(text(f, 'number', 'Number'), 'Number', 1, 9999), integer(text(f, 'year', 'Year'), 'Year', 1900, 2200), text(f, 'title', 'Title', { optional: true }), text(f, 'description', 'Description', { max: 5000, optional: true }), text(f, 'title_ur', 'Title in Urdu', { optional: true }), text(f, 'description_ur', 'Description in Urdu', { max: 5000, optional: true })] as const
}
const IssueFields: FC<{ i?: Partial<Issue> }> = ({ i }) => <><div class="pair"><Field label="Volume" name="volume" type="number" value={i?.volume} min={1} /><Field label="Number" name="number" type="number" value={i?.number} min={1} /><Field label="Year" name="year" type="number" value={i?.year ?? new Date().getUTCFullYear()} min={1900} /></div><Field label="Title" name="title" value={i?.title} optional hint="For special issues." /><Field label="Description" name="description" value={i?.description} rows={3} max={5000} optional /><details open={!!(i?.title_ur || i?.description_ur)}><summary>In Urdu</summary><div class="fields space"><Field label="Title in Urdu" name="title_ur" value={i?.title_ur} optional /><Field label="Description in Urdu" name="description_ur" value={i?.description_ur} rows={3} max={5000} optional hint="Readers of the Urdu site see the English text where these are empty." /></div></details></>
/** The cover as it is, and the form for another one. */
const Cover: FC<{ i: Issue; guide?: boolean }> = ({ i, guide }) => <section class="panel"><h2>Cover</h2><div class="cover-form">{i.cover_key ? <img class="cover-image" src={coverLink(i)} alt={i.cover_alt || 'The cover, without a description yet'} /> : <p class="muted">No picture yet, so readers see the cover in the journal's own design.</p>}
  <div><form method="post" action={`/editor/issues/${i.id}/cover`} enctype="multipart/form-data" class="fields">{guide && <input type="hidden" name="guide" value="1" />}<Field label={i.cover_key ? 'Another picture' : 'Picture'} name="file" type="file" accept={COVER_ACCEPT} optional={!!i.cover_key} hint="Upright, about 1200 by 1650 pixels. Use only a picture that the journal may publish." />
    <Field label="Description of the picture" name="alt" value={i.cover_alt} max={300} optional hint="For readers who cannot see it. One sentence is enough." /><div><button class="button">Save the cover</button></div></form>
    {i.cover_key && <form method="post" action={`/editor/issues/${i.id}/cover/remove`} class="space" data-confirm="Delete this cover picture?"><button class="button danger small">Delete the picture</button></form>}</div></div></section>
const Planned: FC<{ i: Issue }> = ({ i }) => (i.publish_at ? <form method="post" action={`/editor/issues/${i.id}/unplan`} class="warning row"><p>This issue goes online by itself on <strong>{moment(i.publish_at)}</strong>, or with the first visit to the site after that.</p><button class="button quiet small">Take the date back</button></form>
  : i.publish_error ? <p class="warning">This issue was not published on its date. {i.publish_error} Put this right, then publish it or choose a new date.</p> : null)

const uniqueIssue = async (c: C, v: readonly [number, number, ...unknown[]], except = 0) => { if (await one(c.env.DB, 'SELECT 1 FROM issues WHERE volume = ? AND number = ? AND id <> ?', v[0], v[1], except)) throw new UserError('This volume and number already exist.', 409) }
const issueOf = async (c: C) => { const i = await one<Issue>(c.env.DB, 'SELECT * FROM issues WHERE id = ?', id(c)); if (!i) throw new UserError('This issue was not found.', 404); return i }

// ---------- The steps for publishing ----------
const STEPS = ['Details', 'Articles', 'Preview and check', 'Publish']
const at = (i: Issue) => Math.min(Math.max(i.step ?? 0, 1), STEPS.length)
const Guide: FC<PropsWithChildren<{ c: C; i: Issue; step: number }>> = ({ c, i, step, children }) => <Office c={c} title={`Publish ${issueName(i)}`}>
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/editor/issues">Issues</a> / <a href={`/editor/issues/${i.id}`}>{issueName(i)}</a></nav>
  <div class="page-head"><h1>Publish {issueName(i)}</h1><a class="button quiet" href="/editor/issues">Finish later</a></div>
  <p id="guide-progress">Step {step} of {STEPS.length}: {STEPS[step - 1]}</p><progress value={step - 1} max={STEPS.length} aria-labelledby="guide-progress"></progress>
  <Planned i={i} />
  <ol class="steps bare" aria-label="Steps">{STEPS.map((x, n) => <li class={n + 1 < step ? 'done' : ''} aria-current={n + 1 === step ? 'step' : undefined}>{n + 1 < step ? <a href={`/editor/issues/${i.id}/publish?step=${n + 1}`}>{x}</a> : x}</li>)}</ol>
  {children}</Office>
const go = async (c: C, i: Issue, step: number, undo = '') => {
  await run(c.env.DB, 'UPDATE issues SET step = ? WHERE id = ?', step, i.id)
  return c.redirect(`/editor/issues/${i.id}/publish?step=${step}${undo && `&ok=saved&undo=${undo}`}`, 303)
}

type Candidate = Submission & { galley: number; mine: number }
/** Articles in this issue, and accepted ones that wait for an issue. */
const candidates = (c: C, i: Issue) => all<Candidate>(c.env.DB, `SELECT s.*, EXISTS (SELECT 1 FROM files f WHERE f.submission_id = s.id AND f.kind = 'galley') AS galley,
  (s.submitter_id = ?1 OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?2)) AS mine
  FROM submissions s WHERE (s.status = 'scheduled' AND s.issue_id = ?3) OR s.status = 'accepted' ORDER BY s.status = 'scheduled' DESC, s.stage = 'ready' DESC, COALESCE(s.special_id = ?3, 0) DESC, s.section_id, s.id LIMIT 200`, me(c).id, me(c).email, i.id)
const inIssue = (s: Submission) => s.status === 'scheduled'
const missing = (s: Candidate) => (s.stage !== 'ready' ? 'The author has not approved the proof yet.' : !s.galley ? 'It has no final PDF yet.' : '')

issues.get('/editor/issues/:id/publish', async (c) => {
  const i = await issueOf(c)
  if (i.published_at) return c.redirect(`/editor/issues/${i.id}`)
  const asked = Number(c.req.query('step'))
  const step = Number.isInteger(asked) && asked >= 1 && asked <= STEPS.length ? asked : at(i)
  const here = `/editor/issues/${i.id}/publish`
  if (step === 1) return c.html(<Guide c={c} i={i} step={1}><form method="post" action={`${here}/details`} class="panel fields"><h2>Is this right?</h2><IssueFields i={i} /><div><button class="button">Save and go on</button></div></form><Cover i={i} guide /></Guide>)
  const list = await candidates(c, i)
  const people = await authorsOf(c.env.DB, list.map((s) => s.id))
  if (step === 2) {
    const can = list.filter((s) => inIssue(s) || !missing(s))
    const cannot = list.filter((s) => !inIssue(s) && missing(s))
    return c.html(<Guide c={c} i={i} step={2}><form method="post" action={`${here}/articles`} class="panel fields"><h2>Which articles go in?</h2>
      {can.length ? <><p class="muted">Tick the articles for this issue. Pages can be added now or later.</p><ul class="entries bare">{can.map((s) => <li class="pick">{s.mine ? <p>{s.title}<br /><small class="muted">You are an author, so another editor decides about this one.{inIssue(s) && ' It is in this issue.'}</small></p>
        : <><label class="check"><input type="checkbox" name="article" value={s.id} checked={inIssue(s)} /><span><strong dir="auto">{s.title}</strong><br /><span class="muted">{names(people.get(s.id) ?? [])}{s.special_id && (s.special_id === i.id ? '. Sent for this special issue.' : '. Sent for another special issue.')}</span></span></label><Field label="Pages" name={`pages-${s.id}`} value={s.pages} max={20} optional /></>}</li>)}</ul></> : <p class="muted">No accepted article is ready for an issue yet.</p>}
      <div class="row"><button class="button">Save and go on</button><a class="button quiet" href={`${here}?step=1`}>Back</a></div></form>
      {cannot.length > 0 && <section class="panel"><h2>Not ready yet</h2><ul class="lights bare">{cannot.map((s) => <li><span class="status act">Not ready</span><div><h3 dir="auto">{s.title}</h3><p>{missing(s)}</p></div>{!s.mine && <a class="button quiet small" href={`/editor/submissions/${s.id}`}>Fix this<span class="sr">: {s.title}</span></a>}</li>)}</ul></section>}</Guide>)
  }
  const items = list.filter(inIssue)
  const problems = await problemsOf(c, items)
  const stops = problems.filter((p) => p.stops)
  if (step === 3) return c.html(<Guide c={c} i={i} step={3}><section class="panel"><h2>See it as readers will</h2><p>Open the preview, and from there each article. Nobody else can see it yet.</p><p><a class="button" href={`/editor/issues/${i.id}/preview`} target="_blank">Preview this issue<span class="sr"> in a new tab</span></a></p></section>
    <section class="panel"><h2>Checks</h2>{problems.length ? <ul class="lights bare">{problems.map((p) => <li><span class={`status ${p.stops ? 'bad' : 'act'}`}>{p.stops ? 'Needs fixing' : 'Look at this'}</span><div><h3 dir="auto">{p.name}</h3><p>{p.text}</p></div>{p.link && <a class="button quiet small" href={p.link}>Fix this<span class="sr">: {p.name}</span></a>}</li>)}</ul> : <p><span class="status good">Good</span> Every article has its PDF, pages and approvals.</p>}</section>
    {items.some((s) => !s.mine && s.galley) && <section class="panel"><h2>Final PDFs and Google Scholar</h2><p class="muted">Google Scholar reads the details on the article's page and the first page of the PDF. Both must say the same. This does not stop the issue.</p>{await PdfChecks(c, items.filter((s) => !s.mine && s.galley).map((s) => s.id))}</section>}
    <form method="post" action={`${here}/checked`} class="row space">{stops.length ? <p class="muted">Fix what stops the issue, then go on.</p> : <button class="button">It looks right, go on</button>}<a class="button quiet" href={`${here}?step=2`}>Back</a></form></Guide>)
  const readers = (await one<{ n: number }>(c.env.DB, 'SELECT COUNT(*) AS n FROM subscribers WHERE confirmed_at IS NOT NULL'))!.n
  const start = inPakistan(new Date(i.publish_at ?? Date.now() + 86_400_000))
  const ready = !stops.length && items.length > 0
  return c.html(<Guide c={c} i={i} step={4}><section class="panel fields"><h2>Ready to publish</h2>
    {stops.length > 0 && <p class="warning">{stops[0]!.name}: {stops[0]!.text}</p>}
    <ul><li>{items.length === 1 ? 'One article goes' : `${items.length} articles go`} online together, and the issue becomes the current one.</li><li>Every author gets an email.</li>{readers > 0 && <li>{readers === 1 ? 'One reader who asked' : `${readers} readers who asked`} for new issues {readers === 1 ? 'gets' : 'get'} an email{readers > DAILY_ALERTS && `, up to ${DAILY_ALERTS} of them a day`}.</li>}{active(c.get('settings')).some((p) => p.id === 'crossref') && <li>DOIs are registered with Crossref.</li>}<li>This cannot be undone. Later changes are made with a correction or retraction.</li></ul>
    <ul class="entries bare">{items.map((s) => <li><span dir="auto">{s.title}</span>{s.pages && <span class="muted"> · pp. {s.pages}</span>}</li>)}</ul>
    <form method="post" action={here} class="row" data-confirm="Publish this issue and all its articles now?">{ready && <button class="button accent">Publish this issue now</button>}<a class="button quiet" href={`${here}?step=3`}>Back</a></form></section>
    {ready && <form method="post" action={`/editor/issues/${i.id}/plan`} class="panel fields"><h2>Or publish on a date</h2><p class="muted">The issue goes online by itself with the first visit to the site after this time. Until then you can change the issue or take the date back.</p>
      <div class="pair"><Field label="Date" name="date" type="date" value={start.date} min={inPakistan(new Date()).date} /><Field label="Time in Pakistan" name="time" type="time" value={i.publish_at ? start.time : '09:00'} /></div><div><button class="button">{i.publish_at ? 'Change the date' : 'Set the date'}</button></div></form>}</Guide>)
})

interface Problem { name: string; text: string; stops: boolean; link?: string }
/** What an editor should look at before the issue goes out. Only some of it stops the issue. */
async function problemsOf(c: C, items: Candidate[]): Promise<Problem[]> {
  if (!items.length) return [{ name: 'Articles', text: 'This issue has no articles yet.', stops: true, link: `/editor/issues/${id(c)}/publish?step=2` }]
  const found: Problem[] = []
  const held = await Promise.all(active(c.get('settings')).map(async (p) => p.blocks?.(c.env.DB, items)))
  for (const s of items) {
    const link = s.mine ? undefined : `/editor/submissions/${s.id}`
    const add = (text: string, stops: boolean) => found.push({ name: s.title, text, stops, link })
    if (missing(s)) add(missing(s), true)
    for (const h of held) { const reason = h?.get(s.id); if (reason) add(reason, true) }
    if (!s.pages) add('It has no page numbers.', false)
    if (!s.keywords) add('It has no keywords.', false)
    if (!s.refs) add('It has no references, which indexes look for.', false)
  }
  const ranges = items.flatMap((s) => { const m = /^(\d+)(?:-(\d+))?$/.exec(s.pages); return m ? [{ s, from: Number(m[1]), to: Number(m[2] ?? m[1]) }] : [] }).sort((a, b) => a.from - b.from)
  ranges.forEach((r, n) => { const last = ranges[n - 1]; if (last && r.from <= last.to) found.push({ name: r.s.title, text: `Its pages overlap with those of "${last.s.title}".`, stops: false, link: `/editor/issues/${id(c)}/publish?step=2` }) })
  return found.sort((a, b) => Number(b.stops) - Number(a.stops))
}
const open = async (c: C) => { const i = await issueOf(c); if (i.published_at) throw new UserError('This issue is already published.', 409); return i }
issues.post('/editor/issues/:id/publish/details', async (c) => {
  const i = await open(c)
  const v = await readIssue(c)
  await uniqueIssue(c, v, i.id)
  await run(c.env.DB, 'UPDATE issues SET volume = ?, number = ?, year = ?, title = ?, description = ?, title_ur = ?, description_ur = ? WHERE id = ?', ...v, i.id)
  return go(c, i, 2)
})
issues.post('/editor/issues/:id/publish/articles', async (c) => {
  const i = await open(c)
  const f = await readForm(c)
  const db = c.env.DB
  const chosen = new Set(strings(f, 'article').map(Number))
  const list = (await candidates(c, i)).filter((s) => !s.mine)
  const undo = newUndo()
  const changes = list.flatMap((s) => {
    const wanted = chosen.has(s.id)
    if (!wanted && !inIssue(s)) return []
    if (wanted && !inIssue(s) && missing(s)) throw new UserError(`${s.title}: ${missing(s)}`, 409)
    const pages = f[`pages-${s.id}`] === undefined ? s.pages : pagesOf(text(f, `pages-${s.id}`, 'Pages', { max: 20, optional: true }))
    if (wanted && inIssue(s) && pages === s.pages) return []
    return [{ s, to: wanted ? 'scheduled' as const : 'accepted' as const, issue: wanted ? i.id : null, pages }]
  })
  if (chosen.size && [...chosen].some((n) => !list.some((s) => s.id === n))) throw new UserError('Please choose articles from the list.')
  if (!chosen.size && !(await candidates(c, i)).some((s) => s.mine && inIssue(s))) throw new UserError('Please tick at least one article.')
  if (changes.length) await commit(db, [...changes.flatMap(({ s, to, issue, pages }) => [move(db, s.id, [s.status], to), db.prepare('UPDATE submissions SET issue_id = ?, pages = ? WHERE id = ?').bind(issue, pages, s.id), logEvent(db, s.id, me(c).id, issue ? `Scheduled for ${issueName(i)}` : `Taken out of ${issueName(i)}`)]),
    undoable(c, undo, `Articles of ${issueName(i)}`, changes.map(({ s, to, issue, pages }) => ({ do: 'set', table: 'submissions', where: { id: s.id, status: to, issue_id: issue, pages }, values: { status: s.status, issue_id: s.issue_id, pages: s.pages } })))])
  return go(c, i, 3, changes.length ? undo : '')
})
issues.post('/editor/issues/:id/publish/checked', async (c) => go(c, await open(c), 4))

export const pagesOf = (value: string) => {
  const pages = value.replace(/\s*[-–]\s*/, '-')
  if (pages && !/^[\w.]+(-[\w.]+)?$/.test(pages)) throw new UserError('Pages should look like 12-34.')
  return pages
}

// ---------- Previews ----------
issues.get('/editor/issues/:id/preview', async (c) => {
  const i = await issueOf(c)
  return c.html(<IssueView c={c} issue={i} contents={await articles(c.env.DB, 's.issue_id = ?', [i.id], undefined, true)} guests={await guestEditors(c.env.DB, i.id)} preview />)
})
issues.get('/editor/submissions/:id/preview', async (c) => {
  // The page shows only what readers will see, so its own author may look too
  const [a] = await articles(c.env.DB, 's.id = ?', [id(c)], undefined, true)
  if (!a) throw new UserError('An article can be previewed once it is in an issue.', 404)
  return articlePage(c, a, { pdf: `/editor/submissions/${a.id}/preview/pdf` })
})
issues.get('/editor/submissions/:id/preview/pdf', async (c) => {
  const file = await one<FileRow>(c.env.DB, "SELECT f.* FROM files f JOIN submissions s ON s.id = f.submission_id WHERE f.submission_id = ? AND f.kind = 'galley' AND s.status IN ('scheduled', 'published') ORDER BY f.id DESC LIMIT 1", id(c))
  if (!file) throw new UserError('This file was not found.', 404)
  return sendFile(c, file)
})

// ---------- List, details and publishing ----------
issues.get('/editor/issues', async (c) => {
  const list = await all<Issue & { n: number }>(c.env.DB, 'SELECT i.*, (SELECT COUNT(*) FROM submissions s WHERE s.issue_id = i.id) AS n FROM issues i ORDER BY volume DESC, number DESC')
  // The next number of the newest volume is the likely one
  const last = list[0]
  return c.html(<Office c={c} title="Issues"><div class="page-head"><h1>Issues</h1></div>
    <div class="panel">{list.length ? <div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">Issue</th><th scope="col">Articles</th><th scope="col">Status</th><th scope="col">Next</th></tr></thead><tbody>{list.map((i) => <tr><th scope="row"><a href={`/editor/issues/${i.id}`}>{issueName(i)}</a>{i.title && <><br /><small class="muted">{i.title}</small></>}</th><td>{i.n}</td><td>{i.published_at ? <span class="status good">Published {day(i.published_at)}</span> : i.publish_at ? <span class="status act">Planned for {moment(i.publish_at)}</span> : i.publish_error ? <span class="status bad">Not published on its date</span> : <span class="status">In preparation</span>}{!i.published_at && !!i.call_until && <><br /><small class="muted">Papers until {day(i.call_until)}</small></>}</td>
      <td>{!i.published_at && <a class="button small" href={`/editor/issues/${i.id}/publish`}>{i.step ? `Go on with step ${at(i)} of ${STEPS.length}` : 'Prepare to publish'}<span class="sr">: {issueName(i)}</span></a>}</td></tr>)}</tbody></table></div> : <p class="muted">No issues yet.</p>}</div>
    <form method="post" class="panel fields"><h2>New issue</h2><IssueFields i={last && { volume: last.volume, number: last.number + 1 }} /><div><button class="button">Create issue</button></div></form></Office>)
})
issues.post('/editor/issues', async (c) => {
  const v = await readIssue(c)
  await uniqueIssue(c, v)
  const row = await one<{ id: number }>(c.env.DB, 'INSERT INTO issues (volume, number, year, title, description, title_ur, description_ur) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id', ...v)
  return c.redirect(`/editor/issues/${row!.id}?ok=saved`, 303)
})
/** Guest editors and the call for papers. Out of the way for an ordinary issue. */
const Special: FC<{ i: Issue; guests: GuestEditor[]; sent: number }> = ({ i, guests, sent }) => <details class="panel" id="special" open={guests.length > 0 || !!i.call_until || sent > 0}><summary><strong>Special issue: guest editors and call for papers</strong></summary><div class="fields space">
  <p>Guest editors read the papers sent for this issue, invite reviewers and recommend decisions. An editor of the journal decides. Readers see their names with the issue.</p>
  {guests.length > 0 && <ul class="entries bare">{guests.map((g) => <li class="row"><span><strong>{g.given_name} {g.family_name}</strong><br /><span class="muted">{[g.affiliation, g.email].filter(Boolean).join(', ')}</span></span><form method="post" action={`/editor/issues/${i.id}/guests/${g.id}/remove`} data-confirm="Remove this guest editor? They can no longer open the papers of this issue."><button class="button danger small">Remove<span class="sr">: {g.family_name}</span></button></form></li>)}</ul>}
  <form method="post" action={`/editor/issues/${i.id}/guests`} class="fields"><h3>Add a guest editor</h3><Field label="Email" name="email" id="f-guest-email" type="email" /><p class="muted">Fill in the rest only for someone who has no account here yet.</p><div class="pair"><Field label="Given name" name="given_name" optional max={100} /><Field label="Family name" name="family_name" optional max={100} /></div><Field label="Affiliation" name="affiliation" optional /><div><button class="button">Add and send an email</button></div></form>
  {!i.published_at && <form method="post" action={`/editor/issues/${i.id}/call`} class="fields"><h3>Call for papers</h3><Field label="Authors can send papers until" name="until" type="date" value={i.call_until} optional hint="The end of this day in Pakistan. Leave it empty for no call." /><p class="muted">{i.call_until && i.call_until >= inPakistan(new Date()).date ? <>The call is open. <a href="/calls">See it as authors do</a></> : i.call_until ? `The call closed on ${date(i.call_until)}.` : 'The title and description of this issue become the text of the call.'} {sent > 0 && `${sent} ${sent === 1 ? 'paper was' : 'papers were'} sent for this issue.`}</p><div><button class="button">Save the date</button></div></form>}</div></details>
issues.get('/editor/issues/:id', async (c) => {
  const i = await issueOf(c)
  const items = await all<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE issue_id = ? ORDER BY section_id, id', i.id)
  const [people, guests, sent] = await Promise.all([authorsOf(c.env.DB, items.map((s) => s.id)), guestEditors(c.env.DB, i.id), one<{ n: number }>(c.env.DB, 'SELECT COUNT(*) AS n FROM submissions WHERE special_id = ?', i.id)])
  return c.html(<Office c={c} title={issueName(i)}><div class="page-head"><h1>{issueName(i)}</h1><div class="row">{i.published_at ? <a class="button quiet" href={`/issues/${i.id}`}>View on the site</a> : <>{items.length > 0 && <a class="button quiet" href={`/editor/issues/${i.id}/preview`}>Preview</a>}<a class="button accent" href={`/editor/issues/${i.id}/publish`}>{i.step ? `Go on publishing: step ${at(i)} of ${STEPS.length}` : 'Publish this issue'}</a></>}</div></div>
    <Planned i={i} />
    <div class="panel"><h2>Articles</h2>{items.length ? <ul class="entries bare">{items.map((s) => <li><a href={`/editor/submissions/${s.id}`}>{s.title}</a> <StatusTag status={s.status} /><p class="muted">{names(people.get(s.id) ?? [])}{s.pages && ` · pp. ${s.pages}`}</p></li>)}</ul> : <p class="muted">{i.published_at ? 'No articles.' : 'None yet. Choose them with "Publish this issue", one step at a time.'}</p>}</div>
    <form method="post" class="panel fields"><h2>Details</h2><IssueFields i={i} /><div><button class="button">Save</button></div></form>
    <Cover i={i} /><Special i={i} guests={guests} sent={sent!.n} />
    {!i.published_at && !items.length && !sent!.n && <form method="post" action={`/editor/issues/${i.id}/delete`} class="panel" data-confirm="Move this issue to the trash?"><button class="button danger">Delete this issue</button></form>}</Office>)
})
issues.post('/editor/issues/:id', async (c) => {
  const i = await issueOf(c)
  const v = await readIssue(c)
  await uniqueIssue(c, v, i.id)
  const undo = newUndo()
  const [volume, number, year, title, description, title_ur, description_ur] = v
  await c.env.DB.batch([c.env.DB.prepare('UPDATE issues SET volume = ?, number = ?, year = ?, title = ?, description = ?, title_ur = ?, description_ur = ? WHERE id = ?').bind(...v, i.id),
    undoable(c, undo, `Details of ${issueName(i)}`, [{ do: 'set', table: 'issues', where: { id: i.id, volume, number, year, title, description, title_ur, description_ur }, values: { volume: i.volume, number: i.number, year: i.year, title: i.title, description: i.description, title_ur: i.title_ur!, description_ur: i.description_ur! } }])])
  return c.redirect(`/editor/issues/${i.id}?ok=saved&undo=${undo}`, 303)
})
issues.post('/editor/issues/:id/delete', async (c) => {
  const i = await open(c)
  if (await one(c.env.DB, 'SELECT 1 FROM submissions WHERE issue_id = ?', i.id)) throw new UserError('This issue still has articles. Take them out first.', 409)
  if (await one(c.env.DB, 'SELECT 1 FROM submissions WHERE special_id = ?', i.id)) throw new UserError('Papers were sent for this special issue. Change that in their details first.', 409)
  return c.redirect(`/editor/issues?ok=trashed&undo=${await discard(c, 'issue', i.id, issueName(i))}`, 303)
})
issues.post('/editor/issues/:id/publish', async (c) => {
  const i = await issueOf(c)
  await publishIssue(c, i, me(c).id)
  return c.redirect(`/editor/issues/${i.id}?ok=published`, 303)
})

// ---------- Publication on a set date ----------
const ONE_YEAR = 366
issues.post('/editor/issues/:id/plan', async (c) => {
  const i = await open(c)
  const f = await readForm(c)
  const at = fromPakistan(text(f, 'date', 'Date'), text(f, 'time', 'Time'))
  if (!at) throw new UserError('Please choose a date and a time.')
  if (at <= now()) throw new UserError('This time has passed. Choose a later one, or publish now.')
  if (at > inDays(ONE_YEAR)) throw new UserError('Please choose a date within one year.')
  const stop = (await problemsOf(c, (await candidates(c, i)).filter(inIssue))).find((p) => p.stops)
  if (stop) throw new UserError(`${stop.name}: ${stop.text}`, 409)
  await run(c.env.DB, "UPDATE issues SET publish_at = ?, publish_by = ?, publish_error = '', step = 4 WHERE id = ? AND published_at IS NULL", at, me(c).id, i.id)
  return c.redirect(`/editor/issues/${i.id}?ok=planned`, 303)
})
issues.post('/editor/issues/:id/unplan', async (c) => {
  const i = await open(c)
  await run(c.env.DB, "UPDATE issues SET publish_at = NULL, publish_error = '' WHERE id = ? AND published_at IS NULL", i.id)
  return c.redirect(`/editor/issues/${i.id}?ok=unplanned`, 303)
})

// ---------- Cover ----------
issues.post('/editor/issues/:id/cover', async (c) => {
  const i = await issueOf(c)
  const f = await readForm(c)
  const alt = text(f, 'alt', 'Description of the picture', { max: 300, optional: true })
  const upload = f.file instanceof File && f.file.size > 0
  if (!upload && !i.cover_key) throw new UserError('Please choose a picture.')
  if (!upload) await run(c.env.DB, 'UPDATE issues SET cover_alt = ? WHERE id = ?', alt, i.id)
  else {
    const { key, size } = await storeCover(c, i.id, f.file)
    if (!(await run(c.env.DB, "UPDATE issues SET cover_key = ?, cover_size = ?, cover_alt = ?, cover_copy = '', cover_copy_at = '' WHERE id = ? AND cover_key = ?", key, size, alt, i.id, i.cover_key!))) {
      await c.env.FILES.delete(key)
      throw new UserError('Someone else has just changed this cover. Please reload the page.', 409)
    }
    await dropCover(c.env, i)
  }
  return c.redirect(`/editor/issues/${i.id}${f.guide === '1' ? '/publish?step=1&' : '?'}ok=saved`, 303)
})
issues.post('/editor/issues/:id/cover/remove', async (c) => {
  const i = await issueOf(c)
  if (await run(c.env.DB, "UPDATE issues SET cover_key = '', cover_size = 0, cover_alt = '', cover_copy = '', cover_copy_at = '' WHERE id = ? AND cover_key = ? AND cover_key <> ''", i.id, i.cover_key!)) await dropCover(c.env, i)
  return c.redirect(`/editor/issues/${i.id}?ok=saved`, 303)
})

// ---------- Special issue ----------
issues.post('/editor/issues/:id/call', async (c) => {
  const i = await open(c)
  const until = text(await readForm(c), 'until', 'Last day', { optional: true })
  if (until && !fromPakistan(until, '23:59')) throw new UserError('Please choose a date.')
  if (until && until < inPakistan(new Date()).date) throw new UserError('This day has passed. Choose a later one, or leave the date empty to close the call.')
  if (until && !i.title) throw new UserError('Please give the issue a title first. Authors choose it by its title.')
  const undo = newUndo()
  await c.env.DB.batch([c.env.DB.prepare('UPDATE issues SET call_until = ? WHERE id = ?').bind(until, i.id), undoable(c, undo, `Call for papers of ${issueName(i)}`, [{ do: 'set', table: 'issues', where: { id: i.id, call_until: until }, values: { call_until: i.call_until ?? '' } }])])
  return c.redirect(`/editor/issues/${i.id}?ok=saved&undo=${undo}`, 303)
})
issues.post('/editor/issues/:id/guests', async (c) => {
  const i = await issueOf(c)
  const f = await readForm(c)
  const db = c.env.DB
  const address = email(text(f, 'email', 'Email'))
  let person = await one<User>(db, 'SELECT * FROM users WHERE email = ?', address)
  if (!person) {
    const names = [text(f, 'given_name', 'Given name', { max: 100 }), text(f, 'family_name', 'Family name', { max: 100 }), text(f, 'affiliation', 'Affiliation', { optional: true })]
    await run(db, 'INSERT INTO users (email, given_name, family_name, affiliation, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO NOTHING', address, ...names, now())
    person = (await one<User>(db, 'SELECT * FROM users WHERE email = ?', address))!
  }
  if (person.disabled) throw new UserError('This account is disabled. An administrator can open it again under People.', 409)
  if (await one(db, 'SELECT 1 FROM guest_editors WHERE issue_id = ? AND user_id = ?', i.id, person.id)) throw new UserError('This person is a guest editor of this issue already.', 409)
  const link = person.verified_at ? '' : `${origin(c)}/reset?token=${await issueToken(db, person.id, 'password', 14)}`
  const undo = newUndo()
  await db.batch([db.prepare('INSERT INTO guest_editors (issue_id, user_id, created_at) VALUES (?, ?, ?)').bind(i.id, person.id, now()), undoable(c, undo, `Guest editor ${nameOf(person)}`, [{ do: 'remove', table: 'guest_editors', where: { issue_id: i.id, user_id: person.id } }]),
    mail(db, person, 'guest', { issue: `${issueName(i)}${i.title && `: ${i.title}`}`, password_link: link }, `${origin(c)}/guest/${i.id}`, undo)])
  return c.redirect(`/editor/issues/${i.id}?ok=invited&undo=${undo}`, 303)
})
issues.post('/editor/issues/:id/guests/:person/remove', async (c) => {
  const i = await issueOf(c)
  const db = c.env.DB
  const g = await one<{ issue_id: number; user_id: number; created_at: string }>(db, 'DELETE FROM guest_editors WHERE issue_id = ? AND user_id = ? RETURNING *', i.id, id(c, 'person'))
  if (!g) throw new UserError('This person is no longer a guest editor of this issue.', 409)
  const undo = newUndo()
  await undoable(c, undo, `Guest editor removed from ${issueName(i)}`, [{ do: 'insert', table: 'guest_editors', rows: [{ ...g }] }]).run()
  return c.redirect(`/editor/issues/${i.id}?ok=saved&undo=${undo}`, 303)
})
