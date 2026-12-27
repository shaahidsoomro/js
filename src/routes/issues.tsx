// Issues: their details and contents, a preview, and the steps that lead to publishing one
import { Hono } from 'hono'
import type { FC, PropsWithChildren } from 'hono/jsx'
import { type App, type C, type FileRow, type Issue, type Submission, type User, UserError } from '../types'
import { editorOnly, me } from '../lib/auth'
import { all, articles, authorsOf, commit, issueName, logEvent, move, now, one, reindex, run } from '../lib/db'
import { sendFile } from '../lib/files'
import { id, integer, readForm, strings, text } from '../lib/form'
import { mail } from '../lib/mail'
import { day } from '../lib/text'
import { discard } from '../lib/trash'
import { newUndo, undoable } from '../lib/undo'
import { active } from '../plugins'
import { Field, names, origin, StatusTag } from '../views/ui'
import { Office } from '../views/office'
import { articlePage, IssueView } from './public'

export const issues = new Hono<App>()
issues.use('/editor/issues', editorOnly)
issues.use('/editor/issues/*', editorOnly)
issues.use('/editor/submissions/:id/preview', editorOnly)
issues.use('/editor/submissions/:id/preview/pdf', editorOnly)

/** Refuses when a plugin, such as the publication fee, still holds an article back. */
export const clearToPublish = async (c: C, items: Submission[]) => {
  for (const s of items) for (const p of active(c.get('settings'))) {
    const reason = await p.blocks?.(c.env.DB, s)
    if (reason) throw new UserError(`${s.title}: ${reason}`, 409)
  }
}

const readIssue = async (c: C) => {
  const f = await readForm(c)
  return [integer(text(f, 'volume', 'Volume'), 'Volume', 1, 9999), integer(text(f, 'number', 'Number'), 'Number', 1, 9999), integer(text(f, 'year', 'Year'), 'Year', 1900, 2200), text(f, 'title', 'Title', { optional: true }), text(f, 'description', 'Description', { max: 5000, optional: true })] as const
}
const IssueFields: FC<{ i?: Partial<Issue> }> = ({ i }) => <><div class="pair"><Field label="Volume" name="volume" type="number" value={i?.volume} min={1} /><Field label="Number" name="number" type="number" value={i?.number} min={1} /><Field label="Year" name="year" type="number" value={i?.year ?? new Date().getUTCFullYear()} min={1900} /></div><Field label="Title" name="title" value={i?.title} optional hint="For special issues." /><Field label="Description" name="description" value={i?.description} rows={3} max={5000} optional /></>
const uniqueIssue = async (c: C, v: readonly [number, number, ...unknown[]], except = 0) => { if (await one(c.env.DB, 'SELECT 1 FROM issues WHERE volume = ? AND number = ? AND id <> ?', v[0], v[1], except)) throw new UserError('This volume and number already exist.', 409) }
const issueOf = async (c: C) => { const i = await one<Issue>(c.env.DB, 'SELECT * FROM issues WHERE id = ?', id(c)); if (!i) throw new UserError('This issue was not found.', 404); return i }

// ---------- The steps for publishing ----------
const STEPS = ['Details', 'Articles', 'Preview and check', 'Publish']
const at = (i: Issue) => Math.min(Math.max(i.step ?? 0, 1), STEPS.length)
const Guide: FC<PropsWithChildren<{ c: C; i: Issue; step: number }>> = ({ c, i, step, children }) => <Office c={c} title={`Publish ${issueName(i)}`}>
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/editor/issues">Issues</a> / <a href={`/editor/issues/${i.id}`}>{issueName(i)}</a></nav>
  <div class="page-head"><h1>Publish {issueName(i)}</h1><a class="button quiet" href="/editor/issues">Finish later</a></div>
  <p id="guide-progress">Step {step} of {STEPS.length}: {STEPS[step - 1]}</p><progress value={step - 1} max={STEPS.length} aria-labelledby="guide-progress"></progress>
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
  FROM submissions s WHERE (s.status = 'scheduled' AND s.issue_id = ?3) OR s.status = 'accepted' ORDER BY s.status = 'scheduled' DESC, s.stage = 'ready' DESC, s.section_id, s.id LIMIT 200`, me(c).id, me(c).email, i.id)
const inIssue = (s: Submission) => s.status === 'scheduled'
const missing = (s: Candidate) => (s.stage !== 'ready' ? 'The author has not approved the proof yet.' : !s.galley ? 'It has no final PDF yet.' : '')

issues.get('/editor/issues/:id/publish', async (c) => {
  const i = await issueOf(c)
  if (i.published_at) return c.redirect(`/editor/issues/${i.id}`)
  const asked = Number(c.req.query('step'))
  const step = Number.isInteger(asked) && asked >= 1 && asked <= STEPS.length ? asked : at(i)
  const here = `/editor/issues/${i.id}/publish`
  if (step === 1) return c.html(<Guide c={c} i={i} step={1}><form method="post" action={`${here}/details`} class="panel fields"><h2>Is this right?</h2><IssueFields i={i} /><div><button class="button">Save and go on</button></div></form></Guide>)
  const list = await candidates(c, i)
  const people = await authorsOf(c.env.DB, list.map((s) => s.id))
  if (step === 2) {
    const can = list.filter((s) => inIssue(s) || !missing(s))
    const cannot = list.filter((s) => !inIssue(s) && missing(s))
    return c.html(<Guide c={c} i={i} step={2}><form method="post" action={`${here}/articles`} class="panel fields"><h2>Which articles go in?</h2>
      {can.length ? <><p class="muted">Tick the articles for this issue. Pages can be added now or later.</p><ul class="entries bare">{can.map((s) => <li class="pick">{s.mine ? <p>{s.title}<br /><small class="muted">You are an author, so another editor decides about this one.{inIssue(s) && ' It is in this issue.'}</small></p>
        : <><label class="check"><input type="checkbox" name="article" value={s.id} checked={inIssue(s)} /><span><strong dir="auto">{s.title}</strong><br /><span class="muted">{names(people.get(s.id) ?? [])}</span></span></label><Field label="Pages" name={`pages-${s.id}`} value={s.pages} max={20} optional /></>}</li>)}</ul></> : <p class="muted">No accepted article is ready for an issue yet.</p>}
      <div class="row"><button class="button">Save and go on</button><a class="button quiet" href={`${here}?step=1`}>Back</a></div></form>
      {cannot.length > 0 && <section class="panel"><h2>Not ready yet</h2><ul class="lights bare">{cannot.map((s) => <li><span class="status act">Not ready</span><div><h3 dir="auto">{s.title}</h3><p>{missing(s)}</p></div>{!s.mine && <a class="button quiet small" href={`/editor/submissions/${s.id}`}>Fix this<span class="sr">: {s.title}</span></a>}</li>)}</ul></section>}</Guide>)
  }
  const items = list.filter(inIssue)
  const problems = await problemsOf(c, items)
  const stops = problems.filter((p) => p.stops)
  if (step === 3) return c.html(<Guide c={c} i={i} step={3}><section class="panel"><h2>See it as readers will</h2><p>Open the preview, and from there each article. Nobody else can see it yet.</p><p><a class="button" href={`/editor/issues/${i.id}/preview`} target="_blank">Preview this issue<span class="sr"> in a new tab</span></a></p></section>
    <section class="panel"><h2>Checks</h2>{problems.length ? <ul class="lights bare">{problems.map((p) => <li><span class={`status ${p.stops ? 'bad' : 'act'}`}>{p.stops ? 'Needs fixing' : 'Look at this'}</span><div><h3 dir="auto">{p.name}</h3><p>{p.text}</p></div>{p.link && <a class="button quiet small" href={p.link}>Fix this<span class="sr">: {p.name}</span></a>}</li>)}</ul> : <p><span class="status good">Good</span> Every article has its PDF, pages and approvals.</p>}</section>
    <form method="post" action={`${here}/checked`} class="row space">{stops.length ? <p class="muted">Fix what stops the issue, then go on.</p> : <button class="button">It looks right, go on</button>}<a class="button quiet" href={`${here}?step=2`}>Back</a></form></Guide>)
  return c.html(<Guide c={c} i={i} step={4}><section class="panel fields"><h2>Ready to publish</h2>
    {stops.length > 0 && <p class="warning">{stops[0]!.name}: {stops[0]!.text}</p>}
    <ul><li>{items.length === 1 ? 'One article goes' : `${items.length} articles go`} online at once, and the issue becomes the current one.</li><li>Every author gets an email.</li>{active(c.get('settings')).some((p) => p.id === 'crossref') && <li>DOIs are registered with Crossref.</li>}<li>This cannot be undone. Later changes are made with a correction or retraction.</li></ul>
    <ul class="entries bare">{items.map((s) => <li><span dir="auto">{s.title}</span>{s.pages && <span class="muted"> · pp. {s.pages}</span>}</li>)}</ul>
    <form method="post" action={here} class="row" data-confirm="Publish this issue and all its articles now?">{!stops.length && items.length > 0 && <button class="button accent">Publish this issue</button>}<a class="button quiet" href={`${here}?step=3`}>Back</a></form></section></Guide>)
})

interface Problem { name: string; text: string; stops: boolean; link?: string }
/** What an editor should look at before the issue goes out. Only some of it stops the issue. */
async function problemsOf(c: C, items: Candidate[]): Promise<Problem[]> {
  if (!items.length) return [{ name: 'Articles', text: 'This issue has no articles yet.', stops: true, link: `/editor/issues/${id(c)}/publish?step=2` }]
  const found: Problem[] = []
  for (const s of items) {
    const link = s.mine ? undefined : `/editor/submissions/${s.id}`
    const add = (text: string, stops: boolean) => found.push({ name: s.title, text, stops, link })
    if (missing(s)) add(missing(s), true)
    for (const p of active(c.get('settings'))) { const reason = await p.blocks?.(c.env.DB, s); if (reason) add(reason, true) }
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
  await run(c.env.DB, 'UPDATE issues SET volume = ?, number = ?, year = ?, title = ?, description = ? WHERE id = ?', ...v, i.id)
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
  return c.html(<IssueView c={c} issue={i} contents={await articles(c.env.DB, 's.issue_id = ?', [i.id], undefined, true)} preview />)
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
    <div class="panel">{list.length ? <div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">Issue</th><th scope="col">Articles</th><th scope="col">Status</th><th scope="col">Next</th></tr></thead><tbody>{list.map((i) => <tr><th scope="row"><a href={`/editor/issues/${i.id}`}>{issueName(i)}</a></th><td>{i.n}</td><td>{i.published_at ? <span class="status good">Published {day(i.published_at)}</span> : <span class="status">In preparation</span>}</td>
      <td>{!i.published_at && <a class="button small" href={`/editor/issues/${i.id}/publish`}>{i.step ? `Go on with step ${at(i)} of ${STEPS.length}` : 'Prepare to publish'}<span class="sr">: {issueName(i)}</span></a>}</td></tr>)}</tbody></table></div> : <p class="muted">No issues yet.</p>}</div>
    <form method="post" class="panel fields"><h2>New issue</h2><IssueFields i={last && { volume: last.volume, number: last.number + 1 }} /><div><button class="button">Create issue</button></div></form></Office>)
})
issues.post('/editor/issues', async (c) => {
  const v = await readIssue(c)
  await uniqueIssue(c, v)
  const row = await one<{ id: number }>(c.env.DB, 'INSERT INTO issues (volume, number, year, title, description) VALUES (?, ?, ?, ?, ?) RETURNING id', ...v)
  return c.redirect(`/editor/issues/${row!.id}?ok=saved`, 303)
})
issues.get('/editor/issues/:id', async (c) => {
  const i = await issueOf(c)
  const items = await all<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE issue_id = ? ORDER BY section_id, id', i.id)
  const people = await authorsOf(c.env.DB, items.map((s) => s.id))
  return c.html(<Office c={c} title={issueName(i)}><div class="page-head"><h1>{issueName(i)}</h1><div class="row">{i.published_at ? <a class="button quiet" href={`/issues/${i.id}`}>View on the site</a> : <>{items.length > 0 && <a class="button quiet" href={`/editor/issues/${i.id}/preview`}>Preview</a>}<a class="button accent" href={`/editor/issues/${i.id}/publish`}>{i.step ? `Go on publishing: step ${at(i)} of ${STEPS.length}` : 'Publish this issue'}</a></>}</div></div>
    <div class="panel"><h2>Articles</h2>{items.length ? <ul class="entries bare">{items.map((s) => <li><a href={`/editor/submissions/${s.id}`}>{s.title}</a> <StatusTag status={s.status} /><p class="muted">{names(people.get(s.id) ?? [])}{s.pages && ` · pp. ${s.pages}`}</p></li>)}</ul> : <p class="muted">{i.published_at ? 'No articles.' : 'None yet. Choose them with "Publish this issue", one step at a time.'}</p>}</div>
    <form method="post" class="panel fields"><h2>Details</h2><IssueFields i={i} /><div><button class="button">Save</button></div></form>
    {!i.published_at && !items.length && <form method="post" action={`/editor/issues/${i.id}/delete`} class="panel" data-confirm="Move this issue to the trash?"><button class="button danger">Delete this issue</button></form>}</Office>)
})
issues.post('/editor/issues/:id', async (c) => {
  const i = await issueOf(c)
  const v = await readIssue(c)
  await uniqueIssue(c, v, i.id)
  const undo = newUndo()
  const [volume, number, year, title, description] = v
  await c.env.DB.batch([c.env.DB.prepare('UPDATE issues SET volume = ?, number = ?, year = ?, title = ?, description = ? WHERE id = ?').bind(...v, i.id),
    undoable(c, undo, `Details of ${issueName(i)}`, [{ do: 'set', table: 'issues', where: { id: i.id, volume, number, year, title, description }, values: { volume: i.volume, number: i.number, year: i.year, title: i.title, description: i.description } }])])
  return c.redirect(`/editor/issues/${i.id}?ok=saved&undo=${undo}`, 303)
})
issues.post('/editor/issues/:id/delete', async (c) => {
  const i = await open(c)
  if (await one(c.env.DB, 'SELECT 1 FROM submissions WHERE issue_id = ?', i.id)) throw new UserError('This issue still has articles. Take them out first.', 409)
  return c.redirect(`/editor/issues?ok=trashed&undo=${await discard(c, 'issue', i.id, issueName(i))}`, 303)
})
issues.post('/editor/issues/:id/publish', async (c) => {
  const i = await issueOf(c)
  const db = c.env.DB
  const items = await all<Submission & Pick<User, 'email' | 'given_name' | 'family_name'>>(db, "SELECT s.*, u.email, u.given_name, u.family_name FROM submissions s JOIN users u ON u.id = s.submitter_id WHERE s.issue_id = ? AND s.status = 'scheduled'", i.id)
  if (!items.length) throw new UserError('This issue has no scheduled articles.')
  await clearToPublish(c, items)
  if (!(await run(db, 'UPDATE issues SET published_at = ?, step = 0 WHERE id = ? AND published_at IS NULL', now(), i.id))) throw new UserError('This issue is already published.', 409)
  try {
    await commit(db, [...items.flatMap((s) => [move(db, s.id, ['scheduled'], 'published'), db.prepare('UPDATE submissions SET published_at = ? WHERE id = ?').bind(now(), s.id), logEvent(db, s.id, me(c).id, 'Published'),
      mail(db, s, 'published', { title: s.title, issue: issueName(i) }, `${origin(c)}/article/${s.id}`)]), ...active(c.get('settings')).flatMap((p) => p.published?.(c, items.map((s) => ({ id: s.id, volume: i.volume, number: i.number, year: i.year }))) ?? []), ...await reindex(db, items.map((s) => s.id))])
  } catch (e) {
    await run(db, 'UPDATE issues SET published_at = NULL, step = 4 WHERE id = ?', i.id)
    throw e
  }
  return c.redirect(`/editor/issues/${i.id}?ok=published`, 303)
})
