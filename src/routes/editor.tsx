import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type C, type FileRow, type Issue, type Notice, type NoticeKind, type Review, type Settings, type Status, type Submission, type User, UserError } from '../types'
import { editorsFor, guestEditors, handled, HANDLER, mailGuests, placeBySection } from '../lib/access'
import { adminOnly, editorOnly, issueToken, me, sameSecret, sessionProof } from '../lib/auth'
import { all, authorsOf, commit, inDays, issueName, logEvent, move, now, one, reindex, run } from '../lib/db'
import { storeFile } from '../lib/files'
import { email, id, integer, readForm, text, webUrl } from '../lib/form'
import { googleOn } from '../lib/google'
import { connect, consentUrl, disconnect, type Mailbox, mailbox } from '../lib/gmail'
import { mail, MAX_ATTEMPTS, nameOf, signed, wordings } from '../lib/mail'
import { DAILY_ALERTS } from '../lib/alerts'
import { compose, DETAILS, detailsOf, examples, isMessage, type MessageKey, MESSAGES, PLACEHOLDER, type Wording } from '../lib/messages'
import { asLink, emailLogo } from '../lib/logos'
import { safeUrl, day, fill, fromPakistan, inPakistan, list, mailDate, markup } from '../lib/text'
import { Check, Field, names, NOTICE_KINDS, origin, Page, STAGES, STATUS, StatusTag, When } from '../views/ui'
import { Files, readSubmission, saveAuthors, saveDeclarations, type Section, Statements, SubmissionFields } from '../views/submission'
import { documentsFor, stageOf } from '../lib/documents'
import { exportData } from '../lib/data'
import { inspect } from '../lib/checks'
import { drafted, draftOf, dropDraft } from '../lib/drafts'
import { newUndo, undoable } from '../lib/undo'
import { canDiscard, discard } from '../lib/trash'
import { Office, Pager, pageOf, Rare, type Task, Flow, Tasks } from '../views/office'
import { DraftNote } from './drafts'
import { Checks, checksOf } from './indexing'
import { PdfChecks } from './identifiers'
import { Handler, MOST, ownOnly, type Row, rowsOf, Views } from './stages'
import { clearToPublish } from '../lib/publish'
import { pagesOf } from './issues'
import { DECISIONS, letters } from './office'
import { turnOff } from './twostep'
import { active, PLUGINS } from '../plugins'
import { Notes, SendForm, stageNotes, Steps } from './production'
import { AdviceList, adviceOf, cancel, changeDue, inReview, changeType, invite, InviteForm, remind, Reviews, reviewsOf, TypeForm } from './reviewing'
import { forAuthor, inLetters, isReviewType, REVIEW_TYPES } from '../lib/review'
import { reviewersFor } from '../lib/reviewers'
import { type Member, PreviewNote } from './public'
import { casesDue, IntegrityCard } from './integrity'

export const editor = new Hono<App>()
editor.use('/editor', editorOnly)
editor.use('/editor/*', editorOnly)
for (const p of ['/editor/emails', '/editor/emails/*', '/editor/settings', '/editor/settings/*', '/editor/plugins', '/editor/plugins/*', '/editor/users', '/editor/users/*']) editor.use(p, adminOnly)

// ---------- Submissions ----------
/** What waits for an editor or administrator, most urgent first. Each card opens the one that has waited longest. */
async function tasksOf(c: C, all: Row[], box: Mailbox | null): Promise<Task[]> {
  const db = c.env.DB
  const s = c.get('settings')
  const on = (id: string) => active(s).some((p) => p.id === id)
  const mine = '(s.submitter_id = ? OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?))'
  const [paying, refused, setup, advised, dated, broken, papers, cases] = await Promise.all([
    on('fees') ? one<{ id: number; n: number }>(db, `SELECT MIN(s.id) AS id, COUNT(*) AS n FROM payments p JOIN submissions s ON s.id = p.submission_id WHERE s.status <> 'withdrawn' AND p.status IN ('sent', 'waiver_requested') AND NOT ${mine} AND COALESCE(${HANDLER}, ?) = ?`, me(c).id, me(c).email, me(c).id, me(c).id) : null,
    on('crossref') ? one<{ id: number; n: number }>(db, `SELECT MIN(s.id) AS id, COUNT(*) AS n FROM doi_deposits d JOIN submissions s ON s.id = d.submission_id WHERE d.status = 'failed' AND NOT ${mine}`, me(c).id, me(c).email) : null,
    me(c).is_admin && !c.get('practice') ? inspect(c.env, s, box) : null,
    one<{ id: number; n: number }>(db, `SELECT MIN(s.id) AS id, COUNT(DISTINCT s.id) AS n FROM advice a JOIN submissions s ON s.id = a.submission_id AND s.round = a.round WHERE s.status IN ('submitted', 'in_review') AND NOT ${mine} AND COALESCE(${HANDLER}, ?) = ?`, me(c).id, me(c).email, me(c).id, me(c).id),
    db.prepare("SELECT * FROM issues WHERE published_at IS NULL AND (publish_at IS NOT NULL OR publish_error <> '')").all<Issue>().then((r) => r.results),
    one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM doi_checks k JOIN submissions s ON s.id = k.submission_id AND s.doi = k.doi WHERE k.state IN ('missing', 'elsewhere') AND s.status = 'published'"),
    me(c).is_admin ? documentsFor(db, true) : [], casesDue(c),
  ])
  // The list shows the latest change first. What another editor handles is their work, but an administrator still sees when it is late
  const open = all.filter((x) => !x.mine).reverse()
  const rows = open.filter((x) => !x.handler || x.handler === me(c).id)
  const tasks: Task[] = []
  const add = (found: Row[], title: (n: number) => string, text: string, action: string, urgent = false) => {
    if (found.length) tasks.push({ title: title(found.length), text, action, urgent, link: `/editor/submissions/${found[0]!.id}` })
  }
  const some = (one: string, many: string) => (n: number) => (n === 1 ? `1 ${one}` : `${n} ${many}`)
  const review = rows.filter((x) => x.status === 'in_review')
  for (const i of dated.filter((x) => x.publish_error)) tasks.push({ title: `${issueName(i)} was not published on its date`, text: i.publish_error!, action: 'Put it right', link: `/editor/issues/${i.id}/publish?step=3`, urgent: true })
  if (cases.length) tasks.push({ title: some('integrity case needs its next step', 'integrity cases need their next step')(cases.length), text: 'An answer was due, or it is time to go on.', action: 'Open the case', link: cases.length === 1 ? `/editor/cases/${cases[0]!.id}` : '/editor/cases', urgent: true })
  const ending = papers.filter((d) => d.current && stageOf(d))
  if (ending.length) tasks.push({ title: some('document has to be renewed', 'documents have to be renewed')(ending.length), text: `First: ${ending[0]!.title}.`, action: 'See it', link: '/publisher/office/documents', urgent: ending.some((d) => stageOf(d) > 1) })
  if (broken?.n) tasks.push({ title: some('DOI does not lead to its article', 'DOIs do not lead to their articles')(broken.n), text: 'Readers who follow such a link do not find the article.', action: 'See which', link: '/editor/indexing/dois' })
  if (advised?.n) tasks.push({ title: some('manuscript has a guest editor’s recommendation', 'manuscripts have a guest editor’s recommendation')(advised.n), text: 'Read it with the reviews, then decide.', action: 'Decide', link: `/editor/submissions/${advised.id}`, urgent: true })
  add((me(c).is_admin ? open : rows).filter((x) => x.late), some('manuscript has an overdue review', 'manuscripts have overdue reviews'), 'Send a reminder, or invite someone else.', 'See the reviews', true)
  add(review.filter((x) => !x.waiting && x.done >= 2), some('manuscript is ready for a decision', 'manuscripts are ready for a decision'), 'All its reviews have arrived.', 'Decide', true)
  add(rows.filter((x) => x.status === 'submitted'), some('new submission', 'new submissions'), 'Choose who handles it, then invite reviewers or decide.', 'Read it')
  // Given out by section, so an editor who is away could leave it lying
  if (me(c).is_admin) add(open.filter((x) => x.status === 'submitted' && x.handler && x.handler !== me(c).id && x.moved < inDays(-7)), some('new submission has waited a week for its editor', 'new submissions have waited a week for their editors'), 'Ask the editor, or choose another one.', 'See it', true)
  // Guest editors look for reviewers themselves, and get two weeks for it
  add(review.filter((x) => !x.waiting && x.done < 2 && !(x.guests && x.moved > inDays(-14))), some('manuscript has nobody reviewing it', 'manuscripts have nobody reviewing them'), 'It has fewer than two reviews for this round.', 'Invite a reviewer')
  if (paying?.n) tasks.push({ title: some('payment or waiver to check', 'payments or waivers to check')(paying.n), text: 'The author cannot go on until you answer.', action: 'Check it', link: `/editor/submissions/${paying.id}` })
  const accepted = rows.filter((x) => x.status === 'accepted')
  add(accepted.filter((x) => !x.staff && (x.stage === 'copyediting' || x.stage === 'typesetting')), some('accepted article has no copyeditor', 'accepted articles have no copyeditor'), 'Assign someone, or do the step yourself.', 'Assign')
  add(accepted.filter((x) => x.stage === 'ready'), some('article is ready for an issue', 'articles are ready for an issue'), 'The author has approved the proof.', 'Choose an issue')
  const issues = [...new Set(rows.filter((x) => x.status === 'scheduled').map((x) => x.issue_id))].filter((n) => !dated.some((i) => i.id === n))
  if (issues.length) tasks.push({ title: some('issue is waiting to be published', 'issues are waiting to be published')(issues.length), text: 'Check the contents, then publish it when it is complete.', action: 'Publish this issue', link: `/editor/issues/${issues[0]}/publish` })
  add(rows.filter((x) => x.status === 'revisions' && x.updated_at < inDays(-60)), some('revision has not come for 60 days', 'revisions have not come for 60 days'), 'Write to the author, or close the submission.', 'See it')
  if (refused?.n) tasks.push({ title: some('DOI was refused', 'DOIs were refused')(refused.n), text: 'The reason is beside the article.', action: 'See why', link: `/editor/submissions/${refused.id}`, urgent: true })
  if (setup) {
    const left = setup.steps.filter((x) => !x.done && !x.optional).length
    const broken = setup.health.filter((x) => x.state === 'bad')
    if (broken.length) tasks.push({ title: some('part of the site needs fixing', 'parts of the site need fixing')(broken.length), text: `${broken.map((x) => x.name).join(', ')}.`, action: 'See what', link: '/editor/health', urgent: true })
    if (left) tasks.push({ title: some('setup step is left', 'setup steps are left')(left), text: 'The guide shows them one at a time.', action: 'Go on', link: '/editor/health/guide' })
  }
  return tasks.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent))
}

/** For the workspace, which only says how much waits in the office. */
export const officeTasks = async (c: C) => { const [rows, box] = await Promise.all([rowsOf(c, null, false), mailbox(c.env)]); return tasksOf(c, rows, box) }

/** SQL: the viewer ?1 with the address ?2 did not write this paper. */
const OTHERS = 's.submitter_id <> ?1 AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?2)'
/** What comes next, and what happened lately. */
async function latest(c: C) {
  const db = c.env.DB
  const u = me(c)
  const [reviews, issues, events, site] = await Promise.all([
    all<{ id: number; title: string; at: string; name: string }>(db, `SELECT s.id, s.title, r.due_at AS at, u.given_name || ' ' || u.family_name AS name FROM reviews r JOIN submissions s ON s.id = r.submission_id AND s.round = r.round AND s.status = 'in_review' JOIN users u ON u.id = r.reviewer_id WHERE r.status IN ('invited', 'accepted') AND r.due_at < ?3 AND ${OTHERS} ORDER BY r.due_at LIMIT 6`, u.id, u.email, inDays(14)),
    all<Issue>(db, "SELECT * FROM issues WHERE published_at IS NULL AND (publish_at IS NOT NULL OR call_until >= ?) ORDER BY COALESCE(publish_at, call_until) LIMIT 4", day(now())),
    all<{ id: number; title: string; action: string; created_at: string; name: string | null }>(db, `SELECT s.id, s.title, e.action, e.created_at, u.given_name || ' ' || u.family_name AS name FROM events e JOIN submissions s ON s.id = e.submission_id LEFT JOIN users u ON u.id = e.user_id WHERE ${OTHERS} ORDER BY e.id DESC LIMIT 8`, u.id, u.email),
    u.is_admin ? one<{ people: number; fresh: number; reviewers: number; waiting: number }>(db, "SELECT COUNT(*) AS people, COALESCE(SUM(created_at > ?), 0) AS fresh, COALESCE(SUM(is_reviewer = 1 AND disabled = 0), 0) AS reviewers, (SELECT COUNT(*) FROM outbox WHERE sent_at IS NULL AND digest = '') AS waiting FROM users", inDays(-7)) : null,
  ])
  return { reviews, issues, events, site }
}
type Latest = Awaited<ReturnType<typeof latest>>
const Dates: FC<Pick<Latest, 'reviews' | 'issues'>> = ({ reviews, issues }) => <section class="panel"><h2>Next dates</h2>{reviews.length + issues.length ? <ul class="entries bare">
  {reviews.map((r) => <li class="row between"><div><a href={`/editor/submissions/${r.id}`} dir="auto">{r.title}</a><p class="muted">Review by {r.name}</p></div><span class={`status ${r.at < now() ? 'bad' : 'act'}`}>{r.at < now() ? 'Overdue since' : 'Due'} <When at={r.at} /></span></li>)}
  {issues.map((i) => <li class="row between"><div><a href={`/editor/issues/${i.id}`}>{i.title || issueName(i)}</a><p class="muted">{i.publish_at ? 'Will be published' : 'Call for papers ends'}</p></div><span class="status"><When at={i.publish_at ?? i.call_until!} /></span></li>)}</ul> : <p class="muted">Nothing is due in the next two weeks.</p>}</section>
const Happened: FC<Pick<Latest, 'events'>> = ({ events }) => <section class="panel"><h2>Latest changes</h2>{events.length ? <ul class="entries bare">{events.map((e) => <li><a href={`/editor/submissions/${e.id}`} dir="auto">{e.title}</a><p class="muted">{e.action}{e.name && ` · ${e.name}`} · <When at={e.created_at} /></p></li>)}</ul> : <p class="muted">Nothing has happened yet.</p>}</section>
const Site: FC<{ c: C; site: NonNullable<Latest['site']>; box: Mailbox | null }> = ({ c, site, box }) => <section class="panel"><h2>The site</h2><dl class="facts">
  <div><dt><a href="/editor/users">Accounts</a></dt><dd>{site.people}{site.fresh > 0 && `, ${site.fresh} new this week`}</dd></div><div><dt><a href="/editor/reviewers">Reviewers</a></dt><dd>{site.reviewers}</dd></div>
  <div><dt><a href="/editor/emails">Email</a></dt><dd>{c.get('practice') ? 'Not sent here' : <span class={`status ${!box || box.last_error ? 'bad' : 'good'}`}>{!box ? 'Not set up' : box.last_error ? 'Stopped' : site.waiting ? `Working, ${site.waiting} waiting` : 'Working'}</span>}</dd></div>
  <div><dt><a href="/editor/health">Backup</a></dt><dd>{c.get('practice') ? 'Not needed here' : <span class={`status ${!box?.backup || box.backup_error || box.data_error ? 'bad' : 'good'}`}>{!box?.backup ? 'Not turned on' : box.backup_error || box.data_error ? 'Has a problem' : 'Working'}</span>}</dd></div>
  <div><dt><a href="/editor/settings">Journal</a></dt><dd>{c.get('settings').launched === '1' ? 'Open to everyone' : 'Hidden from search engines'}</dd></div></dl></section>

editor.get('/editor', async (c) => {
  const db = c.env.DB
  const status = Object.hasOwn(STATUS, c.req.query('status') ?? '') ? (c.req.query('status') as Status) : null
  const own = ownOnly(c)
  const page = pageOf(c)
  const [counts, rows, queue, box] = await Promise.all([
    all<{ status: Status; n: number }>(db, `SELECT status, COUNT(*) AS n FROM submissions s ${own ? `WHERE ${HANDLER} = ?` : ''} GROUP BY status`, ...(own ? [me(c).id] : [])),
    rowsOf(c, status, own, page),
    one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM outbox WHERE sent_at IS NULL AND digest = ''"),
    mailbox(c.env),
  ])
  const n = (s: Status) => counts.find((x) => x.status === s)?.n ?? 0
  const home = !status && !own && page === 1
  const total = status ? n(status) : counts.reduce((sum, x) => sum + (['published', 'declined', 'withdrawn'].includes(x.status) ? 0 : x.n), 0)
  const [tasks, lately] = home ? await Promise.all([tasksOf(c, rows, box), latest(c)]) : [[], null]
  return c.html(<Office c={c} title="Editorial office">
    <div class="page-head"><h1>{home ? 'Editorial office' : 'Submissions'}</h1></div>
    {(box ? box.last_error : !me(c).is_admin) && <p class="warning">{box ? `Email has stopped: ${box.last_error}` : 'Email is not set up yet, so nothing is being sent.'} {queue!.n} {queue!.n === 1 ? 'message is' : 'messages are'} waiting. An administrator can give people sign-in links under People.</p>}
    {!c.get('practice') && !!me(c).is_admin && !me(c).totp_on && <p class="warning">Your account can open and change everything here, and only a password protects it. <a href="/profile/two-step">Turn on two-step sign-in</a></p>}
    {!!box?.backup && !!box.data_error && <p class="warning">The daily backup of the database has a problem: {box.data_error}</p>}
    {!!box?.backup_error && <p class="warning">The backup of uploaded files has a problem: {box.backup_error}</p>}
    {lately && <><Tasks tasks={tasks} />{total > MOST && <p class="warning">The tasks come from the {MOST} open submissions that changed last. Older ones are on the next page of the list below.</p>}
      <section class="area" aria-labelledby="flow"><h2 id="flow">Where the papers are</h2><Flow label="Submissions by stage" items={(['submitted', 'in_review', 'revisions', 'accepted', 'scheduled', 'published'] as const).map((x) => ({ name: x === 'submitted' ? 'New' : STATUS[x][0], n: n(x), link: `/editor?status=${x}` }))} /></section>
      <div class="halves"><div class="stack"><Dates {...lately} />{lately.site && <Site c={c} site={lately.site} box={box} />}</div><Happened {...lately} /></div>
      <h2 class="list-title">Open submissions</h2></>}
    <Views board={false} own={own} />
    {(!home || n('declined') + n('withdrawn') > 0) && <nav class="tabs" aria-label="Status"><a href={own ? '/editor?mine=1' : '/editor'} aria-current={status ? undefined : 'page'}>Active</a>{(Object.keys(STATUS) as Status[]).filter((x) => n(x) && (!home || x === 'declined' || x === 'withdrawn')).map((s) => <a href={`/editor?status=${s}${own ? '&mine=1' : ''}`} aria-current={status === s ? 'page' : undefined}>{STATUS[s][0]} ({n(s)})</a>)}</nav>}
    <div class="panel">{rows.length ? <div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">ID</th><th scope="col">Title</th><th scope="col">Status</th><th scope="col">Editor</th><th scope="col">Reviews</th><th scope="col">Updated</th></tr></thead><tbody>
      {rows.map((s) => <tr><td class="mono">{s.id}</td><th scope="row">{s.mine ? <>{s.title}<br /><small class="muted">You are an author, so another editor handles this.</small></> : <a href={`/editor/submissions/${s.id}`}>{s.title}</a>}</th><td><StatusTag status={s.status} />{s.status === 'accepted' && s.stage && <><br /><small class="muted">{STAGES[s.stage]}</small></>}</td>
        <td>{s.mine ? '' : <Handler c={c} s={s} />}</td><td>{s.mine ? '' : <>{s.done} done, {s.waiting} open {s.late > 0 && <span class="status bad">{s.late} overdue</span>}</>}</td><td class="mono">{day(s.updated_at)}</td></tr>)}
    </tbody></table></div> : <p class="muted">Nothing here.</p>}<Pager page={page} size={MOST} total={total} link={`/editor?${status ? `status=${status}&` : ''}${own ? 'mine=1&' : ''}`} /></div>
  </Office>)
})

const back = (c: C, s: Submission, ok: string, undo = '') => c.redirect(`/editor/submissions/${s.id}?ok=${ok}${undo && `&undo=${undo}`}`, 303)

editor.get('/editor/submissions/:id', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const [people, section, files, reviews, decisions, events, reviewers, issues, submitter, notes, staff, panels, notices, editors, advice, guests] = await Promise.all([
    authorsOf(db, [s.id]), one<{ title: string }>(db, 'SELECT title FROM sections WHERE id = ?', s.section_id), all<FileRow>(db, 'SELECT * FROM files WHERE submission_id = ? ORDER BY id', s.id),
    reviewsOf(db, s),
    all<{ round: number; decision: string; message: string; created_at: string }>(db, 'SELECT * FROM decisions WHERE submission_id = ? ORDER BY id DESC', s.id),
    all<{ action: string; created_at: string; name: string | null }>(db, "SELECT e.*, u.given_name || ' ' || u.family_name AS name FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE submission_id = ? ORDER BY e.id DESC", s.id),
    reviewersFor(db, me(c), s),
    all<Issue>(db, 'SELECT * FROM issues ORDER BY volume DESC, number DESC'), one<User>(db, 'SELECT * FROM users WHERE id = ?', s.submitter_id),
    stageNotes(db, s.id), all<User>(db, 'SELECT * FROM users WHERE is_copyeditor = 1 AND disabled = 0 ORDER BY family_name'), Promise.all(active(c.get('settings')).map((p) => p.editorPanel?.(c, s))),
    all<Notice>(db, 'SELECT * FROM notices WHERE submission_id = ? ORDER BY id DESC', s.id), editorsFor(db, s.id),
    adviceOf(db, s), s.special_id ? guestEditors(db, s.special_id) : [],
  ])
  const special = issues.find((i) => i.id === s.special_id)
  const chosen = advice.find((a) => String(a.id) === c.req.query('advice') && a.round === s.round)
  const handler = editors.find((e) => e.handles)
  const [draft, templates] = inReview(s) ? await Promise.all([draftOf(c, `decision-${s.id}-${s.round}`), letters(db)]) : [null, []]
  const checks = inReview(s) || s.status === 'revisions' || s.status === 'accepted' ? await checksOf(db, s) : null
  const authors = people.get(s.id) ?? []
  const completed = new Set(reviews.filter((r) => r.status === 'completed').map((r) => r.reviewer_id)).size
  const production = ['accepted', 'scheduled', 'published'].includes(s.status)
  const back_ = returnsTo(s, decisions)
  // The board leads here with the form that a move needs
  const asked = c.req.query('do') ?? ''
  return c.html(<Office c={c} title={s.title}>
    <div class="page-head"><div><h1 dir="auto">{s.title}</h1><p class="muted">Submission {s.id} · {section?.title} · round {s.round} · received <When at={s.submitted_at} /></p></div><StatusTag status={s.status} /></div>
    {handler && handler.id !== me(c).id && <p class="warning">{handler.given_name} {handler.family_name} handles this submission. Please agree with them before you act on it.</p>}
    <div class="columns"><div class="stack">
      {special && <section class="panel"><h2>Special issue</h2><p>Sent for <a href={`/editor/issues/${special.id}`}>{issueName(special)}{special.title && `: ${special.title}`}</a>. {guests.length ? `Guest ${guests.length === 1 ? 'editor' : 'editors'}: ${names(guests)}. They can invite reviewers and recommend a decision. You make it.` : 'It has no guest editor.'}</p></section>}
      <Reviews base={`/editor/submissions/${s.id}`} reviews={reviews} certify />
      <AdviceList s={s} advice={advice} use={inReview(s)} />
      {checks && <Checks {...checks} />}
      <IntegrityCard c={c} s={s} />
      {inReview(s) && <TypeForm s={s} base={`/editor/submissions/${s.id}`} asked={reviews.length > 0} />}
      {inReview(s) && <InviteForm c={c} base={`/editor/submissions/${s.id}`} s={s} authors={authors} reviewers={reviewers} asked={asked === 'invite'} />}
      {inReview(s) && <form method="post" action={`/editor/submissions/${s.id}/decide`} class="panel fields" data-confirm="Send this decision to the author?" data-draft={`decision-${s.id}-${s.round}`} data-go={Object.hasOwn(DECISIONS, asked) ? '' : undefined}><h2>Decision</h2><DraftNote draft={draft} />
        {completed < 2 && <p class="warning">{completed === 1 ? 'Only one review is' : 'No reviews are'} complete. The peer review policy promises at least two before acceptance.</p>}
        <div data-letters hidden><div class="field"><label for="f-letter">Start from a letter</label><select id="f-letter" name="letter"><option value="">Choose…</option>{templates.map((l) => <option value={l.id} data-decision={l.decision} data-body={fill(c.get('settings'), l.body).replaceAll('{title}', s.title)}>{l.name}</option>)}</select><small><a href="/editor/letters">Change the letters</a></small></div></div>
        <Field label="Decision" name="decision" value={Object.hasOwn(DECISIONS, asked) ? asked : drafted(draft, 'decision')} options={[['', 'Choose…'], ...Object.entries(DECISIONS)]} /><Field label="Message to the author" name="message" value={chosen?.message ?? drafted(draft, 'message')} rows={12} max={20000} hint="The email adds a greeting, the decision, the reviewers' comments for this round without their names, and your signature. Open reviews are cancelled." /><Field label="Revision due" name="due_on" type="date" value={drafted(draft, 'due_on') || day(inDays(REVISION_DAYS))} optional hint="Only used when you ask for revisions." /><div class="row"><button class="button">Record decision</button><button class="button quiet" formaction={`/editor/submissions/${s.id}/decide/preview`} formtarget="_blank">Preview the email</button></div></form>}
      {s.status === 'accepted' && <section class="panel"><h2>Production</h2><Steps stage={s.stage} />
        <Rare c={c} label="Choose the copyeditor or change the step" open={!staff.some((u) => u.id === s.staff_id)}><form method="post" action={`/editor/submissions/${s.id}/stage`} class="fields"><input type="hidden" name="from" value={s.stage} /><div class="pair"><Field label="Copyeditor" name="staff" value={s.staff_id ?? ''} optional options={[['', 'No one yet'], ...staff.map((u) => [u.id, `${u.given_name} ${u.family_name}`] as const)]} hint="Give people the Copyeditor role under People." /><Field label="Step" name="stage" value={s.stage} options={Object.entries(STAGES)} hint="Steps normally move on by themselves. Change this to repeat or skip one. Whoever has to act next gets an email." /></div><div><button class="button quiet">Save</button></div></form></Rare>
        {s.stage !== 'ready' && <details><summary>Do this step yourself</summary><SendForm s={s} /></details>}</section>}
      {notes.length > 0 && <section class="panel"><h2>Production messages</h2><Notes notes={notes} /></section>}
      {production && <form method="post" action={`/editor/submissions/${s.id}/production`} enctype="multipart/form-data" class="panel fields" data-go={asked === 'schedule' ? '' : undefined}><div class="row"><h2>Publication</h2>{s.status === 'scheduled' && <a class="button quiet small" href={`/editor/submissions/${s.id}/preview`}>Preview the article</a>}</div>
        <Field label="Issue" name="issue" value={s.issue_id ?? ''} options={[...(s.status === 'published' ? [] : [['', 'Not scheduled'] as const]), ...issues.filter((i) => s.status !== 'published' || i.id === s.issue_id).map((i) => [i.id, `${issueName(i)}${i.published_at ? ', published' : ''}`] as const)]} optional hint={s.status === 'published' ? undefined : 'Choosing a published issue publishes the article immediately.'} />
        <div class="pair"><Field label="Pages" name="pages" value={s.pages} optional max={20} hint="For example 12-34" /><Field label="DOI" name="doi" value={s.doi} optional max={200} hint={active(c.get('settings')).some((p) => p.id === 'crossref') ? 'Leave empty to have one assigned on publication.' : 'Register it with your DOI agency first.'} /></div>
        <Field label={files.some((f) => f.kind === 'galley') ? 'Replace the final PDF' : 'Final PDF'} name="file" type="file" accept=".pdf" optional hint="Needed before scheduling. The latest PDF is the one readers get." /><div><button class="button">Save</button></div></form>}
      {production && files.some((f) => f.kind === 'galley') && <section class="panel"><h2>PDF and Google Scholar</h2>{await PdfChecks(c, [s.id])}</section>}
      {s.status === 'published' && <section class="panel"><h2>Corrections and retractions</h2>
        {notices.length > 0 && <ul class="entries bare">{notices.map((n) => <li><strong>{NOTICE_KINDS[n.kind]}</strong> <span class="muted"><When at={n.created_at} /></span><p class="keep prose">{n.body}</p><form method="post" action={`/editor/submissions/${s.id}/notices/${n.id}/remove`} data-confirm="Remove this notice from the article? Do this only if it was a mistake or a concern has been settled."><button class="button quiet small">Remove</button></form></li>)}</ul>}
        <details><summary>Add a notice</summary><form method="post" action={`/editor/submissions/${s.id}/notices`} class="fields space" data-confirm="Publish this notice with the article and email the author?">
          <Field label="Type" name="kind" options={[['', 'Choose…'], ...Object.entries(NOTICE_KINDS)]} hint="Correction: an error that leaves the findings sound. Expression of concern: a serious doubt that is still being looked into. Retraction: the findings cannot be relied on." />
          <Field label="Notice" name="body" rows={6} max={5000} hint="Readers see this above the article. Say what is wrong, why, and who decided. For a retraction, the article stays online and its title begins with RETRACTED; also replace its PDF above with one marked as retracted on every page." /><div><div class="row"><button class="button">Publish notice</button><button class="button quiet" formaction="/editor/preview" formtarget="_blank">Preview</button></div></div></form></details></section>}
      <CloseForm s={s} /><ReopenForm s={s} back={back_} />
      {decisions.length > 0 && <section class="panel"><h2>Decisions</h2><ul class="entries bare">{decisions.map((d) => <li><strong>{{ accept: 'Accept', revisions: 'Revisions', decline: 'Decline' }[d.decision]}</strong> <span class="muted">round {d.round} · <When at={d.created_at} /></span><p class="keep">{d.message}</p></li>)}</ul></section>}
      <section class="panel prose"><h2>Abstract</h2><p class="keep" dir="auto">{s.abstract}</p>{s.title_alt && <><h3 dir="auto">{s.title_alt}</h3><p class="keep" dir="auto">{s.abstract_alt}</p></>}<p class="muted">{s.keywords}</p><h2>Declarations</h2><Statements s={s} />{s.note && <><h2>{s.round > 1 ? 'Response to the reviewers' : 'Note to the editor'}</h2><p class="keep">{s.note}</p></>}</section>
    </div>
    <aside class="side" aria-label="Submission details">
      <section class="block"><h2>Editor</h2><div>{!handler && <p>No one handles this yet, so every editor gets its messages.</p>}
        {!handler && editors.some((e) => e.id === me(c).id) && <form method="post" action={`/editor/submissions/${s.id}/editor`}><button class="button" name="editor" value={me(c).id}>I will handle this</button></form>}
        <form method="post" action={`/editor/submissions/${s.id}/editor`} class={`fields ${handler ? '' : 'space'}`}><Field label="Handled by" name="editor" value={handler?.id ?? ''} optional options={[['', 'No one yet'], ...editors.map((e) => [e.id, `${e.given_name} ${e.family_name}`] as const)]} /><div><button class="button quiet">Save</button></div></form></div></section>
      <section class="block"><h2>Files</h2><div><Files files={files} /></div></section>
      <section class="block"><h2>Authors</h2><ul>{authors.map((a) => <li><strong>{a.given_name} {a.family_name}</strong><br /><a href={`mailto:${a.email}`}>{a.email}</a><br /><span class="muted">{a.affiliation}</span></li>)}<li class="muted">Sent by {submitter?.given_name} {submitter?.family_name}</li></ul></section>
      <a class="button quiet" href={`/editor/submissions/${s.id}/edit`}>Edit details</a>
      {panels}
      {!!me(c).is_admin && canDiscard(s) && <form method="post" action={`/editor/submissions/${s.id}/delete`} data-confirm="Move this submission, its files and its reviews to the trash? It can be restored for 30 days. Nobody gets an email."><button class="button danger">Delete this submission</button></form>}
      <section class="block"><h2>History</h2><ul>{events.map((e) => <li>{e.action}<br /><small class="muted">{e.name} · {day(e.created_at)}</small></li>)}</ul></section>
    </aside></div>
  </Office>)
})

/** Special issues a submission can belong to: those in preparation with a call or guest editors, and its own. */
const specialsFor = (c: C, s: Submission) => all<Issue>(c.env.DB, "SELECT * FROM issues i WHERE i.id = ? OR (published_at IS NULL AND (call_until <> '' OR EXISTS (SELECT 1 FROM guest_editors g WHERE g.issue_id = i.id))) ORDER BY volume DESC, number DESC", s.special_id)
editor.get('/editor/submissions/:id/edit', async (c) => {
  const s = await handled(c)
  const [people, sections, specials] = await Promise.all([authorsOf(c.env.DB, [s.id]), all<Section>(c.env.DB, 'SELECT id, title, description, title_ur, description_ur FROM sections ORDER BY position'), specialsFor(c, s)])
  return c.html(<Office c={c} title="Edit details"><div class="page-head"><h1>Edit details</h1></div><form method="post" class="panel fields"><SubmissionFields s={s} authors={people.get(s.id) ?? [{}]} sections={sections} specials={specials} /><div class="row"><button class="button">Save</button><a class="button quiet" href={`/editor/submissions/${s.id}`}>Cancel</a></div></form></Office>)
})
editor.post('/editor/submissions/:id/edit', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const v = readSubmission(await readForm(c), await all<{ id: number }>(db, 'SELECT id FROM sections'), await specialsFor(c, s))
  await db.batch([db.prepare('UPDATE submissions SET section_id = ?, special_id = ?, title = ?, abstract = ?, keywords = ?, refs = ?, language = ?, title_alt = ?, abstract_alt = ?, updated_at = ? WHERE id = ?').bind(v.section, v.special, v.title, v.abstract, v.keywords, v.refs, v.language, v.title_alt, v.abstract_alt, now(), s.id), ...saveAuthors(db, s.id, v.authors), saveDeclarations(db, s.id, v.declared), logEvent(db, s.id, me(c).id, 'Details edited'), ...active(c.get('settings')).flatMap((p) => p.changed?.(c, s.id) ?? [])])
  await db.batch(await reindex(db, [s.id]))
  if (v.special && v.special !== s.special_id) { const news = await mailGuests(c, s, 'new_submission', { title: v.title }); if (news.length) await db.batch(news) }
  // Sent to the wrong section at first: the editor of the right one gets it, unless someone handles it already
  if (v.section !== s.section_id && !(await editorsFor(db, s.id)).some((e) => e.handles)) {
    const placed = await placeBySection(c, { id: s.id, title: v.title })
    if (placed.length) await db.batch(placed)
  }
  return back(c, s, 'saved')
})

editor.post('/editor/submissions/:id/editor', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const chosen = text(await readForm(c), 'editor', 'Editor', { optional: true })
  const editors = await editorsFor(db, s.id)
  const next = editors.find((e) => String(e.id) === chosen)
  if (chosen && !next) throw new UserError('Please choose an editor from the list. Authors of a submission cannot handle it.')
  if (next?.handles || (!next && !s.editor_id)) return back(c, s, 'saved')
  const undo = newUndo()
  await db.batch([db.prepare('UPDATE submissions SET editor_id = ? WHERE id = ?').bind(next?.id ?? null, s.id), undoable(c, undo, 'Change of editor', [{ do: 'set', table: 'submissions', where: { id: s.id, editor_id: next?.id ?? null }, values: { editor_id: s.editor_id } }], s.id), logEvent(db, s.id, me(c).id, next ? `Editor: ${next.given_name} ${next.family_name}` : 'Editor removed'),
    ...(next && next.id !== me(c).id ? [mail(db, next, 'handling', { title: s.title }, `${origin(c)}/editor/submissions/${s.id}`, undo)] : [])])
  return back(c, s, 'saved', undo)
})
editor.post('/editor/submissions/:id/invite', async (c) => { const s = await handled(c); return back(c, s, 'invited', await invite(c, s)) })
editor.post('/editor/submissions/:id/review-type', async (c) => { const s = await handled(c); await changeType(c, s); return back(c, s, 'saved') })
editor.post('/editor/submissions/:id/reviews/:review/remind', async (c) => { const s = await handled(c); await remind(c, s); return back(c, s, 'reminded') })
editor.post('/editor/submissions/:id/reviews/:review/due', async (c) => { const s = await handled(c); return back(c, s, 'reviewmoved', await changeDue(c, s)) })
editor.post('/editor/submissions/:id/reviews/:review/cancel', async (c) => { const s = await handled(c); return back(c, s, 'cancelled', await cancel(c, s)) })

editor.post('/editor/submissions/:id/delete', adminOnly, async (c) => {
  const s = await handled(c)
  if (await one(c.env.DB, 'SELECT 1 FROM cases WHERE submission_id = ?', s.id)) throw new UserError('An integrity case belongs to this submission, so it has to stay.', 409)
  if (!canDiscard(s)) throw new UserError('Only new, declined and withdrawn submissions can be deleted.', 409)
  return c.redirect(`/editor?ok=trashed&undo=${await discard(c, 'submission', s.id, s.title)}`, 303)
})

/** The email for a decision. A paper that no reviewer has finished with gets the letter for the first screening. */
async function decisionMail(c: C, s: Submission, to: Status, message: string, due: string) {
  const reviews = await all<{ round: number; comments_author: string; answers: string; name: string }>(c.env.DB, "SELECT r.round, r.comments_author, r.answers, u.given_name || ' ' || u.family_name AS name FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.submission_id = ? AND r.status = 'completed' ORDER BY r.id", s.id)
  const key: MessageKey = to === 'accepted' ? 'accepted' : to === 'revisions' ? 'revisions' : reviews.length ? 'declined' : 'desk_declined'
  // Numbered as on the author's page
  const comments = reviews.filter((r) => r.round === s.round && r.comments_author).map((r, i) => `Reviewer ${i + 1}${s.review_type === 'open' ? `, ${r.name}` : ''}:\n${forAuthor(r)}`).join('\n\n')
  return [key, { title: s.title, id: String(s.id), ...inLetters(s.review_type), message, reviews: comments, revise_by: due && mailDate(due), ...signed(me(c)) }] as const
}
/** The last day for a revision: the one the editor chose, or in 30 days. */
const REVISION_DAYS = 30
const revisionDue = (f: Parameters<typeof text>[0], to: Status) => {
  if (to !== 'revisions') return ''
  const due = text(f, 'due_on', 'Revision due', { optional: true }) || day(inDays(REVISION_DAYS))
  if (!fromPakistan(due, '12:00') || due < inPakistan(new Date()).date) throw new UserError('Please choose a day from today for the revision.')
  return due
}
/** The decision email as the author will get it. Nothing is saved or sent. */
editor.post('/editor/submissions/:id/decide/preview', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const to = ({ accept: 'accepted', revisions: 'revisions', decline: 'declined' } as Record<string, Status>)[text(f, 'decision', 'Decision', { optional: true })]
  const u = (await one<User>(c.env.DB, 'SELECT * FROM users WHERE id = ?', s.submitter_id))!
  if (!to) throw new UserError('Please choose a decision first. Each one has its own email.')
  const [key, details] = await decisionMail(c, s, to, text(f, 'message', 'Message to the author', { max: 20000, optional: true }) || '(no message yet)', revisionDue(f, to))
  c.set('email', true)
  return c.html(compose((await wordings(c.env.DB))(key), { name: nameOf(u), ...details, link: `${origin(c)}/submissions/${s.id}` }, c.get('settings'), asLink(await emailLogo(c.env.DB, c.get('settings')))).html)
})
editor.post('/editor/submissions/:id/decide', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const db = c.env.DB
  const decision = text(f, 'decision', 'Decision')
  const to = ({ accept: 'accepted', revisions: 'revisions', decline: 'declined' } as Record<string, Status>)[decision]
  if (!to) throw new UserError('Please choose a decision.')
  const message = text(f, 'message', 'Message to the author', { max: 20000 })
  if (message.includes('[[')) throw new UserError('Please complete the parts of the letter that are in [[ ]], or delete them.')
  const due = revisionDue(f, to)
  const [key, details] = await decisionMail(c, s, to, message, due)
  const [submitter, open] = await Promise.all([one<User>(db, 'SELECT * FROM users WHERE id = ?', s.submitter_id), all<User & { review: number; review_status: string }>(db, "SELECT u.*, r.id AS review, r.status AS review_status FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.submission_id = ? AND r.status IN ('invited', 'accepted')", s.id)])
  const undo = newUndo()
  const time = now()
  const plugins = to === 'accepted' ? active(c.get('settings')) : []
  await commit(db, [
    undoable(c, undo, `Decision: ${STATUS[to][0]}`, [
      { do: 'set', table: 'submissions', where: { id: s.id, status: to, stage: to === 'accepted' ? 'copyediting' : s.stage, round: s.round }, values: { status: s.status, stage: s.stage } },
      { do: 'remove', table: 'decisions', where: { submission_id: s.id, editor_id: me(c).id, created_at: time } },
      ...open.map((r) => ({ do: 'set' as const, table: 'reviews' as const, where: { id: r.review, status: 'cancelled' }, values: { status: r.review_status } })),
      // The letter comes back as a draft, so nothing has to be written twice
      { do: 'insert', table: 'drafts', rows: [{ user_id: me(c).id, key: `decision-${s.id}-${s.round}`, data: JSON.stringify({ decision, message, due_on: due }), updated_at: time }] },
      ...plugins.flatMap((p) => p.unaccepted?.(c, s) ?? []),
    ], s.id),
    move(db, s.id, ['submitted', 'in_review'], to), ...(to === 'accepted' ? [db.prepare("UPDATE submissions SET stage = 'copyediting' WHERE id = ?").bind(s.id)] : []), db.prepare('INSERT INTO decisions (submission_id, round, editor_id, decision, message, due_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(s.id, s.round, me(c).id, decision, message, due, time),
    db.prepare("UPDATE reviews SET status = 'cancelled' WHERE submission_id = ? AND status IN ('invited', 'accepted')").bind(s.id), dropDraft(c, `decision-${s.id}-${s.round}`), logEvent(db, s.id, me(c).id, `Decision: ${STATUS[to][0]}`),
    mail(db, submitter!, key, details, `${origin(c)}/submissions/${s.id}`, undo),
    ...open.map((r) => mail(db, r, 'review_closed', { title: s.title }, '', undo)),
    ...plugins.flatMap((p) => p.accepted?.(c, s, submitter!, undo) ?? []),
  ])
  return back(c, s, 'decided', undo)
})

/** Waiting for an author who does not answer. A paper under review gets a decision instead, and one in an issue is taken out first. */
const CLOSABLE: Status[] = ['revisions', 'accepted']
/** Where a closed or declined submission goes when it is opened again: to the step that it had reached, or to the editor. */
function returnsTo(s: Submission, decisions: { round: number; decision: string }[]): Status {
  const last = decisions.find((d) => d.round === s.round)?.decision
  return s.status !== 'withdrawn' ? 'submitted' : s.stage ? 'accepted' : last === 'revisions' ? 'revisions' : 'submitted'
}
const CloseForm: FC<{ s: Submission }> = ({ s }) => (CLOSABLE.includes(s.status) ? <section class="panel"><details><summary>Close this submission</summary><form method="post" action={`/editor/submissions/${s.id}/close`} class="fields space" data-confirm="Close this submission and email the author?">
  <p>For an author who no longer answers. It leaves the list of open work and is kept as withdrawn. You can reopen it later.</p>
  <Field label="Reason for the author" name="reason" rows={4} max={5000} hint="The author gets this by email. Say what you waited for and since when." /><div><button class="button danger">Close this submission</button></div></form></details></section> : null)
const ReopenForm: FC<{ s: Submission; back: Status }> = ({ s, back }) => (s.status === 'declined' || s.status === 'withdrawn' ? <section class="panel"><details><summary>Reopen this submission</summary><form method="post" action={`/editor/submissions/${s.id}/reopen`} class="fields space" data-confirm="Reopen this submission and email the author?">
  <p>{s.status === 'declined' ? 'For an appeal that was accepted, or a decision made by mistake. An editor who was not involved in the decision should take over: choose them under Editor.' : 'Only when the author agrees, because a withdrawn paper may have been sent to another journal.'} {back === 'accepted' ? 'It returns to production.' : back === 'revisions' ? 'It waits for the revision again.' : 'It returns to the editors, who can invite reviewers and decide again.'} Earlier reviews and decisions are kept.</p>
  <Field label="Message to the author" name="reason" rows={4} max={5000} />{back === 'revisions' && <Field label="Revision due" name="due_on" type="date" value={day(inDays(REVISION_DAYS))} />}<div><button class="button">Reopen this submission</button></div></form></details></section> : null)
const submitterOf = async (c: C, s: Submission) => (await one<User>(c.env.DB, 'SELECT * FROM users WHERE id = ?', s.submitter_id))!

editor.post('/editor/submissions/:id/close', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const message = text(await readForm(c), 'reason', 'Reason for the author', { max: 5000 })
  if (!CLOSABLE.includes(s.status)) throw new UserError('Only a submission that waits for a revision or is in production can be closed.', 409)
  const undo = newUndo()
  await commit(db, [move(db, s.id, [s.status], 'withdrawn'), undoable(c, undo, 'Closed submission', [{ do: 'set', table: 'submissions', where: { id: s.id, status: 'withdrawn', round: s.round, stage: s.stage }, values: { status: s.status } }], s.id),
    logEvent(db, s.id, me(c).id, `Closed by the editor: ${message}`), mail(db, await submitterOf(c, s), 'closed', { title: s.title, id: String(s.id), message, ...signed(me(c)) }, `${origin(c)}/submissions/${s.id}`, undo)])
  return back(c, s, 'closed', undo)
})
editor.post('/editor/submissions/:id/reopen', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const db = c.env.DB
  const message = text(f, 'reason', 'Message to the author', { max: 5000 })
  if (s.status !== 'declined' && s.status !== 'withdrawn') throw new UserError('This submission is open already.', 409)
  const decisions = await all<{ id: number; round: number; decision: string; due_on: string }>(db, 'SELECT id, round, decision, due_on FROM decisions WHERE submission_id = ? ORDER BY id DESC', s.id)
  const to = returnsTo(s, decisions)
  const due = revisionDue(f, to)
  const asked = to === 'revisions' ? decisions.find((d) => d.round === s.round) : undefined
  const undo = newUndo()
  await commit(db, [move(db, s.id, [s.status], to), ...(asked ? [db.prepare('UPDATE decisions SET due_on = ? WHERE id = ?').bind(due, asked.id)] : []),
    undoable(c, undo, 'Reopened submission', [{ do: 'set', table: 'submissions', where: { id: s.id, status: to, round: s.round, stage: s.stage }, values: { status: s.status } }, ...(asked ? [{ do: 'set' as const, table: 'decisions' as const, where: { id: asked.id, due_on: due }, values: { due_on: asked.due_on } }] : [])], s.id),
    logEvent(db, s.id, me(c).id, `Reopened: ${message}`),
    mail(db, await submitterOf(c, s), 'reopened', { title: s.title, id: String(s.id), message, next: to === 'accepted' ? 'It continues where it stopped in production.' : to === 'revisions' ? `Please send your revised manuscript by ${mailDate(due)}.` : 'An editor will consider it again and write to you with a decision.', ...signed(me(c)) }, `${origin(c)}/submissions/${s.id}`, undo)])
  return back(c, s, 'reopened', undo)
})

editor.post('/editor/submissions/:id/production', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const db = c.env.DB
  if (!['accepted', 'scheduled', 'published'].includes(s.status)) throw new UserError('Only accepted submissions can be published.', 409)
  const pages = pagesOf(text(f, 'pages', 'Pages', { max: 20, optional: true }))
  const doi = text(f, 'doi', 'DOI', { max: 200, optional: true }).replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '')
  if (doi && !/^10\.\d{4,9}\/[^\s<>"]+$/.test(doi)) throw new UserError('This DOI is not valid. It should look like 10.1234/abc.')
  if (doi && await one(db, 'SELECT 1 FROM submissions WHERE doi = ? AND id <> ?', doi, s.id)) throw new UserError('Another article already has this DOI.')
  const chosen = text(f, 'issue', 'Issue', { optional: true })
  const issue = chosen ? await one<Issue>(db, 'SELECT * FROM issues WHERE id = ?', integer(chosen, 'Issue', 1, Number.MAX_SAFE_INTEGER)) : null
  if (chosen && !issue) throw new UserError('Please choose an issue from the list.')
  if (s.status === 'published' && issue?.id !== s.issue_id) throw new UserError('A published article cannot move to another issue.', 409)
  const upload = f.file instanceof File && f.file.size > 0 ? f.file : null
  if (issue && !upload && !(await one(db, "SELECT 1 FROM files WHERE submission_id = ? AND kind = 'galley'", s.id))) throw new UserError('Please add the final PDF before choosing an issue.')
  if (issue && s.stage !== 'ready') throw new UserError('Production is not finished. The author has to approve the proof before the article can be scheduled.', 409)
  if (s.status === 'published' && s.doi && doi !== s.doi && await one(db, 'SELECT 1 FROM doi_deposits WHERE submission_id = ? AND registered_at IS NOT NULL', s.id)) throw new UserError('This DOI is registered with Crossref, so it cannot change.', 409)
  const to: Status = !issue ? 'accepted' : issue.published_at ? 'published' : 'scheduled'
  const goesLive = to === 'published' && s.status !== 'published'
  if (goesLive) await clearToPublish(c, [s])
  const file = upload ? [await storeFile(c, upload, s.id, 'galley', s.round)] : []
  const submitter = goesLive ? await one<User>(db, 'SELECT * FROM users WHERE id = ?', s.submitter_id) : null
  // What readers can see already is not taken back, and neither is a file
  const undo = to === 'published' || upload ? '' : newUndo()
  await commit(db, [
    ...(undo ? [undoable(c, undo, 'Publication details', [{ do: 'set', table: 'submissions', where: { id: s.id, status: to, issue_id: issue?.id ?? null, pages, doi }, values: { status: s.status, issue_id: s.issue_id, pages: s.pages, doi: s.doi } }], s.id)] : []),
    move(db, s.id, [s.status], to), db.prepare('UPDATE submissions SET issue_id = ?, pages = ?, doi = ?, published_at = CASE WHEN ? THEN ? ELSE published_at END WHERE id = ?').bind(issue?.id ?? null, pages, doi, goesLive ? 1 : 0, now(), s.id), ...file,
    ...active(c.get('settings')).flatMap((p) => (goesLive ? p.published?.(c, [{ id: s.id, volume: issue!.volume, number: issue!.number, year: issue!.year }]) : s.status === 'published' ? p.changed?.(c, s.id) : []) ?? []),
    logEvent(db, s.id, me(c).id, goesLive ? 'Published' : issue ? `Publication details saved: ${issueName(issue)}` : 'Publication details saved'), ...await reindex(db, [s.id]),
    ...(submitter ? [mail(db, submitter, 'published', { title: s.title, issue: issueName(issue!) }, `${origin(c)}/article/${s.id}`)] : []),
  ])
  return back(c, s, goesLive ? 'live' : to === 'scheduled' ? 'scheduled' : 'saved', undo)
})

// ---------- Corrections and retractions ----------
/** Statements that let harvesters and Crossref know the article's record changed. */
const recordChanged = (c: C, s: Submission) => [c.env.DB.prepare('UPDATE submissions SET updated_at = ? WHERE id = ?').bind(now(), s.id), ...active(c.get('settings')).flatMap((p) => p.changed?.(c, s.id) ?? [])]
editor.post('/editor/submissions/:id/notices', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const db = c.env.DB
  if (s.status !== 'published') throw new UserError('Only published articles can have a notice.', 409)
  const kind = text(f, 'kind', 'Type') as NoticeKind
  if (!Object.hasOwn(NOTICE_KINDS, kind)) throw new UserError('Please choose a type.')
  const body = text(f, 'body', 'Notice', { max: 5000 })
  const author = (await one<User>(db, 'SELECT * FROM users WHERE id = ?', s.submitter_id))!
  await db.batch([db.prepare('INSERT INTO notices (submission_id, kind, body, user_id, created_at) VALUES (?, ?, ?, ?, ?)').bind(s.id, kind, body, me(c).id, now()), logEvent(db, s.id, me(c).id, `${NOTICE_KINDS[kind]} published`),
    mail(db, author, 'notice', { title: s.title, notice: NOTICE_KINDS[kind].toLowerCase(), message: body }, `${origin(c)}/article/${s.id}`), ...recordChanged(c, s)])
  return back(c, s, 'saved')
})
editor.post('/editor/submissions/:id/notices/:notice/remove', async (c) => {
  const s = await handled(c)
  const n = await one<Notice>(c.env.DB, 'DELETE FROM notices WHERE id = ? AND submission_id = ? RETURNING *', id(c, 'notice'), s.id)
  if (!n) throw new UserError('This notice was not found.', 404)
  // The history keeps the words, so the record shows what readers once saw
  await c.env.DB.batch([logEvent(c.env.DB, s.id, me(c).id, `${NOTICE_KINDS[n.kind]} of ${day(n.created_at)} removed. It said: ${n.body}`), ...recordChanged(c, s)])
  return back(c, s, 'saved')
})

// ---------- Content ----------
const MARKUP = 'Write {journal} or {acronym} to insert the current name, and {fees} for the fee policy. Leave a blank line between paragraphs. Use ## for headings, - for lists, **bold** and [link text](https://address).'
editor.get('/editor/content', async (c) => {
  const [pages, news, board] = await Promise.all([all<{ slug: string; title: string; published: number }>(c.env.DB, 'SELECT * FROM pages ORDER BY position'), all<{ id: number; title: string; published_at: string }>(c.env.DB, 'SELECT * FROM announcements ORDER BY published_at DESC'), all<Member>(c.env.DB, 'SELECT * FROM board ORDER BY position, id')])
  return c.html(<Office c={c} title="Content"><div class="page-head"><h1>Content</h1></div>
    <section class="panel"><h2>Pages</h2><ul class="entries bare">{pages.map((p) => <li><a href={`/editor/pages/${p.slug}`}>{p.title}</a> <span class={`status ${p.published ? 'good' : 'act'}`}>{p.published ? 'Published' : 'Draft'}</span></li>)}</ul></section>
    <section class="panel"><h2>Announcements</h2>{news.length > 0 && <ul class="entries bare">{news.map((n) => <li><a href={`/editor/announcements/${n.id}`}>{n.title}</a> <span class="muted">{day(n.published_at)}</span></li>)}</ul>}<p><a class="button" href="/editor/announcements/new">New announcement</a></p></section>
    <form method="post" action="/editor/front" class="panel fields" id="front"><h2>Announcement bar and visit counter</h2>
      <Field label="Moving announcements" name="ticker" rows={4} max={2000} optional value={c.get('settings').ticker ?? ''} hint="One per line, at most eight. To add a link, write: Text | /p/about or Text | https://address. They move along above the header of every public page. Leave empty for none. {journal} inserts the journal's name." />
      <Field label="Moving announcements in Urdu" name="ticker_ur" rows={3} max={2000} optional value={c.get('settings').ticker_ur ?? ''} hint="Shown on the Urdu pages. When empty, the English lines are shown." />
      <Check name="ticker_news" checked={c.get('settings').ticker_news === '1'} label="Also show open calls for papers and the announcements of the last 90 days" /><Check name="visits_shown" checked={c.get('settings').visits_shown === '1'} label="Show the number of visits in the footer" />
      <div><button class="button">Save</button></div></form>
    <form method="post" action="/editor/board" class="panel fields"><h2>Editorial board</h2><Field label="Members" name="board" rows={8} max={40000} optional value={board.map((b) => [b.name, b.role, b.affiliation].join(' | ')).join('\n')} hint="One person per line: Name | Role | Affiliation. List people only once they have agreed." /><Field label="Members in Urdu" name="board_ur" rows={8} max={40000} optional value={board.some((b) => b.name_ur || b.role_ur || b.affiliation_ur) ? board.map((b) => [b.name_ur, b.role_ur, b.affiliation_ur].join(' | ')).join('\n') : ''} hint="The same people in the same order, one per line: Name | Role | Affiliation. Leave a part empty between the lines to show it in English." /><div><button class="button">Save board</button></div></form></Office>)
})
editor.get('/editor/pages/:slug', async (c) => {
  const p = await one<{ slug: string; title: string; title_ur: string; body: string; body_ur: string; published: number }>(c.env.DB, 'SELECT * FROM pages WHERE slug = ?', c.req.param('slug'))
  if (!p) throw new UserError('This page was not found.', 404)
  return c.html(<Office c={c} title={p.title}><div class="page-head"><h1>Edit page</h1><a class="button quiet" href={`/p/${p.slug}`}>View</a></div><form method="post" class="panel fields"><Field label="Title" name="title" value={p.title} /><Field label="Text" name="body" value={p.body} rows={18} max={60000} hint={MARKUP} /><Field label="Title in Urdu" name="title_ur" value={p.title_ur} optional /><Field label="Text in Urdu" name="body_ur" value={p.body_ur} rows={10} max={60000} optional hint="While this is empty, Urdu readers see the English text with a note." /><Check name="published" checked={!!p.published} label="Show this page to everyone" /><div class="row"><button class="button">Save</button>{PREVIEW}</div></form></Office>)
})
editor.post('/editor/pages/:slug', async (c) => {
  const f = await readForm(c)
  const slug = c.req.param('slug')
  const old = await one<{ title: string; body: string; title_ur: string; body_ur: string; published: number }>(c.env.DB, 'SELECT title, body, title_ur, body_ur, published FROM pages WHERE slug = ?', slug)
  if (!old) throw new UserError('This page was not found.', 404)
  const values = { title: text(f, 'title', 'Title'), body: text(f, 'body', 'Text', { max: 60000 }), title_ur: text(f, 'title_ur', 'Title in Urdu', { optional: true }), body_ur: text(f, 'body_ur', 'Text in Urdu', { max: 60000, optional: true }), published: f.published === '1' ? 1 : 0 }
  const undo = newUndo()
  await c.env.DB.batch([c.env.DB.prepare('UPDATE pages SET title = ?, body = ?, title_ur = ?, body_ur = ?, published = ? WHERE slug = ?').bind(...Object.values(values), slug), undoable(c, undo, `Page: ${old.title}`, [{ do: 'set', table: 'pages', where: { slug, ...values }, values: old }])])
  return c.redirect(`/editor/pages/${slug}?ok=saved&undo=${undo}`, 303)
})
/** Shows the text in a new tab as readers will see it, before it is saved. */
const PREVIEW = <button class="button quiet" formaction="/editor/preview" formtarget="_blank">Preview</button>
editor.post('/editor/preview', async (c) => {
  const f = await readForm(c)
  const kind = text(f, 'kind', 'Type', { optional: true }) as NoticeKind
  const [title, body] = [text(f, 'title', 'Title', { optional: true }) || 'No title yet', text(f, 'body', 'Text', { max: 60000, optional: true })]
  return c.html(<Page c={c} title={`Preview: ${title}`}><PreviewNote />{Object.hasOwn(NOTICE_KINDS, kind) ? <section class={`record ${kind}`}><h2>{NOTICE_KINDS[kind]}</h2><p class="muted"><When at={now()} /></p><p class="keep prose" dir="auto">{body}</p></section>
    : <article class="panel"><h1 dir="auto">{title}</h1><div class="prose" dir="auto">{markup(fill(c.get('settings'), body))}</div></article>}</Page>)
})
const newsId = (c: C) => (c.req.param('id') === 'new' ? null : id(c))
editor.get('/editor/announcements/:id', async (c) => {
  const key = newsId(c)
  const n = key ? await one<{ id: number; title: string; title_ur: string; body: string; body_ur: string }>(c.env.DB, 'SELECT * FROM announcements WHERE id = ?', key) : null
  if (key && !n) throw new UserError('This announcement was not found.', 404)
  return c.html(<Office c={c} title="Announcement"><div class="page-head"><h1>{n ? 'Edit announcement' : 'New announcement'}</h1></div><form method="post" class="panel fields"><Field label="Title" name="title" value={n?.title} /><Field label="Text" name="body" value={n?.body} rows={12} max={20000} hint={MARKUP} /><Field label="Title in Urdu" name="title_ur" value={n?.title_ur} optional /><Field label="Text in Urdu" name="body_ur" value={n?.body_ur} rows={10} max={20000} optional hint="While this is empty, Urdu readers get a machine translation. When you change the English text, change this too." /><div class="row"><button class="button">{n ? 'Save' : 'Publish'}</button>{PREVIEW}</div></form>
    {n && <form method="post" action={`/editor/announcements/${n.id}/delete`} class="panel" data-confirm="Move this announcement to the trash?"><button class="button danger">Delete</button></form>}</Office>)
})
editor.post('/editor/announcements/:id', async (c) => {
  const f = await readForm(c)
  const key = newsId(c)
  const v = { title: text(f, 'title', 'Title'), body: text(f, 'body', 'Text', { max: 20000 }), title_ur: text(f, 'title_ur', 'Title in Urdu', { optional: true }), body_ur: text(f, 'body_ur', 'Text in Urdu', { max: 20000, optional: true }) }
  if (key) {
    const old = await one<typeof v>(c.env.DB, 'SELECT title, body, title_ur, body_ur FROM announcements WHERE id = ?', key)
    if (!old) throw new UserError('This announcement was not found.', 404)
    const undo = newUndo()
    await c.env.DB.batch([c.env.DB.prepare('UPDATE announcements SET title = ?, body = ?, title_ur = ?, body_ur = ? WHERE id = ?').bind(...Object.values(v), key), undoable(c, undo, `Announcement: ${old.title}`, [{ do: 'set', table: 'announcements', where: { id: key, ...v }, values: old }])])
    return c.redirect(`/editor/content?ok=saved&undo=${undo}`, 303)
  }
  await run(c.env.DB, 'INSERT INTO announcements (title, body, title_ur, body_ur, published_at) VALUES (?, ?, ?, ?, ?)', ...Object.values(v), now())
  return c.redirect('/editor/content?ok=saved', 303)
})
editor.post('/editor/announcements/:id/delete', async (c) => {
  const n = await one<{ id: number; title: string }>(c.env.DB, 'SELECT id, title FROM announcements WHERE id = ?', id(c))
  if (!n) throw new UserError('This announcement was not found.', 404)
  return c.redirect(`/editor/content?ok=trashed&undo=${await discard(c, 'announcement', n.id, n.title)}`, 303)
})
editor.post('/editor/front', async (c) => {
  const f = await readForm(c)
  const next: [string, string][] = [...(['ticker', 'ticker_ur'] as const).map((key): [string, string] => {
    const lines = text(f, key, 'Moving announcements', { max: 2000, optional: true }).split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length > 8) throw new UserError('Please write at most eight moving announcements.')
    for (const line of lines) {
      const [label = '', link, ...rest] = line.split('|').map((x) => x.trim())
      if (!label || label.length > 160 || rest.length) throw new UserError(`Each announcement needs a text of up to 160 letters, and at most one link: ${line.slice(0, 80)}`)
      if (link !== undefined && !safeUrl(link)) throw new UserError(`This link does not work: ${link.slice(0, 80)}. Start it with https:// or, for a page of the journal, with /.`)
    }
    return [key, lines.join('\n')]
  }), ['ticker_news', f.ticker_news === '1' ? '1' : '0'], ['visits_shown', f.visits_shown === '1' ? '1' : '0']]
  return c.redirect(`/editor/content?ok=saved${await changeSettings(c, 'Announcement bar and visit counter', next)}`, 303)
})
editor.post('/editor/board', async (c) => {
  const f = await readForm(c)
  const lines = (name: string, label: string) => list(text(f, name, label, { max: 40000, optional: true }), /\n/).map((l) => l.split('|').map((x) => x.trim()))
  const [people, urdu] = [lines('board', 'Members'), lines('board_ur', 'Members in Urdu')]
  if (people.some((p) => !p[0] || !p[1])) throw new UserError('Each line needs a name and a role: Name | Role | Affiliation.')
  if (urdu.length && urdu.length !== people.length) throw new UserError(`The Urdu list needs one line for each member, in the same order. It has ${urdu.length}, and there are ${people.length} members.`)
  const undo = newUndo()
  const old = await all<{ [K in keyof Member]: string } & { position: number }>(c.env.DB, 'SELECT name, role, affiliation, name_ur, role_ur, affiliation_ur, position FROM board ORDER BY position, id')
  await c.env.DB.batch([undoable(c, undo, 'Editorial board', [{ do: 'replace', table: 'board', rows: old }]), c.env.DB.prepare('DELETE FROM board'), ...people.map((p, i) => c.env.DB.prepare('INSERT INTO board (name, role, affiliation, name_ur, role_ur, affiliation_ur, position) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(p[0]!, p[1]!, p[2] ?? '', urdu[i]?.[0] ?? '', urdu[i]?.[1] ?? '', urdu[i]?.[2] ?? '', i))])
  return c.redirect(`/editor/content?ok=saved&undo=${undo}`, 303)
})

// ---------- People (administrators) ----------
const ROLES = [['is_admin', 'Administrator'], ['is_editor', 'Editor'], ['is_reviewer', 'Reviewer'], ['is_copyeditor', 'Copyeditor'], ['is_publisher', 'Publisher: sees numbers and documents, never the names of authors and reviewers']] as const
const roleName = (label: string) => label.split(':')[0]
editor.get('/editor/users', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const page = pageOf(c)
  const users = await all<User & { total: number }>(c.env.DB, "SELECT *, COUNT(*) OVER () AS total FROM users WHERE ? = '' OR instr(lower(email || ' ' || given_name || ' ' || family_name), lower(?)) ORDER BY is_admin DESC, is_editor DESC, family_name, id LIMIT 200 OFFSET ?", q, q, (page - 1) * 200)
  return c.html(<Office c={c} title="People"><div class="page-head"><h1>People</h1></div><form class="panel row" role="search"><label class="sr" for="uq">Search people</label><input id="uq" name="q" type="search" value={q} placeholder="Name or email" style="flex:1;width:auto" /><button class="button">Search</button></form>
    <div class="panel scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Roles</th></tr></thead><tbody>{users.map((u) => <tr><th scope="row"><a href={`/editor/users/${u.id}`}>{u.family_name}, {u.given_name}</a></th><td>{u.email}{!u.verified_at && <> <span class="status act">Not confirmed</span></>}{!!u.totp_on && <> <span class="status good">Two-step</span></>}</td><td>{u.disabled ? <span class="status bad">Disabled</span> : ROLES.filter(([k]) => u[k]).map(([, l]) => roleName(l)).join(', ') || 'Author'}</td></tr>)}</tbody></table><Pager page={page} size={200} total={users[0]?.total ?? 0} link={`/editor/users?${q ? `q=${encodeURIComponent(q)}&` : ''}`} /></div>
    <form method="post" class="panel fields"><h2>Add a person</h2><div class="pair"><Field label="Given name" name="given_name" max={100} /><Field label="Family name" name="family_name" max={100} /></div><Field label="Email" name="email" type="email" />{ROLES.map(([k, l]) => <Check name={k} label={l} />)}<div><button class="button">Add and send invitation</button></div></form></Office>)
})
editor.post('/editor/users', async (c) => {
  const f = await readForm(c)
  const address = email(text(f, 'email', 'Email'))
  const u = await one<{ id: number }>(c.env.DB, 'INSERT INTO users (email, given_name, family_name, is_admin, is_editor, is_reviewer, is_copyeditor, is_publisher, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (email) DO NOTHING RETURNING id', address, text(f, 'given_name', 'Given name', { max: 100 }), text(f, 'family_name', 'Family name', { max: 100 }), ...ROLES.map(([k]) => (f[k] === '1' ? 1 : 0)), now())
  if (!u) throw new UserError('Someone with this email already has an account.', 409)
  await mail(c.env.DB, { email: address, given_name: text(f, 'given_name', 'Given name'), family_name: text(f, 'family_name', 'Family name', { optional: true }) }, 'account', {}, `${origin(c)}/reset?token=${await issueToken(c.env.DB, u.id, 'password', 7)}`).run()
  return c.redirect(`/editor/users/${u.id}?ok=saved`, 303)
})
const userOf = async (c: C) => { const u = await one<User>(c.env.DB, 'SELECT * FROM users WHERE id = ?', id(c)); if (!u) throw new UserError('This person was not found.', 404); return u }
const UserPage: FC<{ c: C; u: User; link?: string }> = ({ c, u, link }) => <Office c={c} title={`${u.given_name} ${u.family_name}`}><div class="page-head"><div><h1>{u.given_name} {u.family_name}</h1><p class="muted">{u.email}{u.affiliation && ` · ${u.affiliation}`}</p></div></div>
  {link && <section class="panel"><h2>Password link</h2><p>Send this to {u.given_name} privately. It works once, for seven days, and is not shown again.</p><p id="pw-link" class="mono prose">{link}</p><button type="button" class="button" data-copy-from="pw-link">Copy</button></section>}
  <form method="post" action={`/editor/users/${u.id}`} class="panel fields"><h2>Roles</h2>{ROLES.map(([k, l]) => <Check name={k} label={l} checked={!!u[k]} />)}{!!u.is_publisher && !!(u.is_editor || u.is_admin) && <p class="muted">This person is also {u.is_editor ? 'an editor' : 'an administrator'}, and sees names in that role.</p>}<Check name="disabled" label="Disabled: cannot sign in" checked={!!u.disabled} /><div><button class="button">Save</button></div></form>
  <form method="post" action={`/editor/users/${u.id}/link`} class="panel fields" data-plain><h2>Password link</h2><p>If email does not reach this person, create a link they can use to choose a password.</p><div><button class="button quiet">Create link</button></div></form>
  {!!u.totp_on && <form method="post" action={`/editor/users/${u.id}/two-step`} class="panel fields" data-confirm="Turn off two-step sign-in for this person?"><h2>Two-step sign-in</h2><p>This account needs a code from a phone. Turn it off only if {u.given_name} has lost both the phone and the recovery codes, and only after you have made sure that it is really them who asks.</p><div><button class="button danger">Turn off</button></div></form>}</Office>
editor.get('/editor/users/:id', async (c) => c.html(<UserPage c={c} u={await userOf(c)} />))
editor.post('/editor/users/:id', async (c) => {
  const u = await userOf(c)
  const f = await readForm(c)
  const [admin, ed, reviewer, copyeditor, publisher] = ROLES.map(([k]) => (f[k] === '1' ? 1 : 0)) as [number, number, number, number, number]
  const disabled = f.disabled === '1' ? 1 : 0
  if (u.id === me(c).id && (!admin || disabled)) throw new UserError('You cannot remove your own administrator access. Ask another administrator.')
  const undo = newUndo()
  const given = ROLES.filter(([k]) => f[k] === '1').map(([, l]) => roleName(l))
  c.set('audit', `Roles of ${nameOf(u)} (person ${u.id}): ${given.join(', ') || 'none'}${disabled ? ', disabled' : ''}`)
  const roles = { is_admin: admin, is_editor: ed, is_reviewer: reviewer, is_copyeditor: copyeditor, is_publisher: publisher, disabled }
  await c.env.DB.batch([undoable(c, undo, `Roles of ${nameOf(u)}`, [{ do: 'set', table: 'users', where: { id: u.id, ...roles }, values: { is_admin: u.is_admin, is_editor: u.is_editor, is_reviewer: u.is_reviewer, is_copyeditor: u.is_copyeditor, is_publisher: u.is_publisher, disabled: u.disabled } }]), c.env.DB.prepare('UPDATE users SET is_admin = ?, is_editor = ?, is_reviewer = ?, is_copyeditor = ?, is_publisher = ?, disabled = ? WHERE id = ?').bind(admin, ed, reviewer, copyeditor, publisher, disabled, u.id), c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND ? = 1').bind(u.id, disabled)])
  return c.redirect(`/editor/users/${u.id}?ok=saved&undo=${undo}`, 303)
})
editor.post('/editor/users/:id/two-step', async (c) => {
  const u = await userOf(c)
  await c.env.DB.batch(turnOff(c.env.DB, u.id))
  return c.redirect(`/editor/users/${u.id}?ok=saved`, 303)
})
editor.post('/editor/users/:id/link', async (c) => {
  const u = await userOf(c)
  return c.html(<UserPage c={c} u={u} link={`${origin(c)}/reset?token=${await issueToken(c.env.DB, u.id, 'password', 7)}`} />)
})

// ---------- Plugins (administrators) ----------
editor.get('/editor/plugins', (c) => {
  const s = c.get('settings')
  return c.html(<Office c={c} title="Plugins"><div class="page-head"><h1>Plugins</h1></div>{PLUGINS.map((p) => {
    const on = active(s).includes(p)
    const problems = on ? p.problems?.(c.env, s) ?? [] : []
    return <form method="post" action={`/editor/plugins/${p.id}`} class="panel fields"><div class="row"><h2>{p.name}</h2><span class={`status ${on ? (problems.length ? 'act' : 'good') : ''}`}>{on ? (problems.length ? 'Needs attention' : 'On') : 'Off'}</span></div><p>{p.description}</p>
      {problems.length > 0 && <ul class="warning">{problems.map((x) => <li>{x}</li>)}</ul>}
      <Check name="on" checked={on} label={`Use ${p.name}`} />
      {p.settings.length > 0 && <details open={on}><summary>Settings</summary><div class="fields space">{p.settings.map((x) => (x.checkbox ? <Check name={x.key} checked={s[x.key] === '1'} label={x.label} /> : <Field label={x.label} name={x.key} value={s[x.key]} rows={x.rows} max={2000} hint={x.hint} optional />))}</div></details>}
      <div><button class="button">Save</button></div></form>
  })}</Office>)
})
editor.post('/editor/plugins/:id', async (c) => {
  const p = PLUGINS.find((x) => x.id === c.req.param('id'))
  if (!p) throw new UserError('This plugin was not found.', 404)
  const f = await readForm(c)
  const on = f.on === '1'
  const values = p.settings.map((x) => {
    if (x.checkbox) return [x.key, f[x.key] === '1' ? '1' : '0'] as const
    const v = text(f, x.key, x.label, { max: 2000, optional: !(on && x.required) })
    return [x.key, v && x.check ? x.check(v) : v] as const
  })
  await saveSettings(c.env.DB, [...values, [`plugin_${p.id}`, on ? '1' : '0']])
  return c.redirect('/editor/plugins?ok=saved', 303)
})

// ---------- Settings (administrators) ----------
const saveSettings = (db: D1Database, values: (readonly [string, string])[]) => db.batch(values.map(([k, v]) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').bind(k, v)))
const issn = (v: string) => {
  if (!v) return ''
  const digits = v.toUpperCase().replace('-', '')
  const check = (11 - ([...digits.slice(0, 7)].reduce((sum, d, i) => sum + Number(d) * (8 - i), 0) % 11)) % 11
  if (!/^\d{4}-?\d{3}[\dX]$/i.test(v) || digits[7] !== (check === 10 ? 'X' : String(check))) throw new UserError(`"${v}" is not a valid ISSN.`)
  return `${digits.slice(0, 4)}-${digits.slice(4)}`
}
export const SETTINGS: { key: string; label: string; hint?: string; rows?: number; required?: boolean; check?: (v: string) => string }[] = [
  { key: 'name', label: 'Journal name', required: true }, { key: 'acronym', label: 'Abbreviation' }, { key: 'publisher', label: 'Publisher', required: true }, { key: 'publisher_url', label: 'Publisher website', check: webUrl },
  { key: 'introduction', label: 'Introduction', rows: 3, hint: 'Shown on the homepage and in search results.' }, { key: 'introduction_ur', label: 'Introduction in Urdu', rows: 3 }, { key: 'labels', label: 'Homepage labels', hint: 'Separate with semicolons. State only what is true today.' },
  { key: 'issn_online', label: 'Online ISSN', check: issn, hint: 'Leave empty until the ISSN is assigned.' }, { key: 'issn_print', label: 'Print ISSN', check: issn }, { key: 'frequency', label: 'Frequency', hint: 'For example: Two issues per year' },
  { key: 'licence_name', label: 'Licence', hint: 'For example: CC BY 4.0' }, { key: 'licence_url', label: 'Licence web address', check: webUrl }, { key: 'contact_email', label: 'Contact email', check: (v) => (v ? email(v) : ''), hint: 'Shown publicly. Replies to journal mail go here.' }, { key: 'phone', label: 'Telephone' }, { key: 'address', label: 'Postal address', rows: 3 },
  { key: 'indexing', label: 'Indexed and archived in', rows: 3, hint: 'One per line: Name | https://address. List a service only once it has accepted the journal. Google Scholar, Scopus, Web of Science, Semantic Scholar and Crossref appear with their logo.' }, { key: 'indexing_planned', label: 'Indexing in preparation', rows: 4, hint: 'One name per line. The homepage says that these do not index the journal yet, and shows no logo. Leave empty to say nothing.' }, { key: 'author_links', label: 'Extra links for authors', rows: 3, hint: 'One per line: Name | https://address' },
  { key: 'review_days', label: 'Days to complete a review', required: true, check: (v) => String(integer(v, 'Days to complete a review', 3, 180)) }, { key: 'similarity_limit', label: 'Similarity limit in percent', check: (v) => (v ? String(integer(v, 'Similarity limit in percent', 1, 100)) : ''), hint: 'Scores above it are marked for the editors. The author guidelines name the same limit, so change both.' }, { key: 'site_url', label: 'Public address of this site', check: (v) => webUrl(v).replace(/\/+$/, ''), hint: 'For example https://journal.example.org. Used in links, citations and email.' },
]
// ---------- Emails ----------
const messageOf = (c: C): MessageKey => { const key = c.req.param('key') ?? ''; if (!isMessage(key)) throw new UserError('This message was not found.', 404); return key }
async function readWording(c: C, key: MessageKey): Promise<Wording> {
  const f = await readForm(c)
  const w = { subject: text(f, 'subject', 'Subject', { max: 200 }), body: text(f, 'body', 'Text', { max: 10000 }), button: MESSAGES[key].button && text(f, 'button', 'Button', { max: 60 }) }
  const known: string[] = detailsOf(key)
  const unknown = [...`${w.subject} ${w.body} ${w.button}`.matchAll(PLACEHOLDER)].find((m) => !known.includes(m[1]!))
  if (unknown) throw new UserError(`This message cannot use ${unknown[0]}. The details it can use are listed below the form.`)
  if (/\{\w+\}/.test(w.button)) throw new UserError('The button cannot use details in curly brackets.')
  const missing = MESSAGES[key].needs?.find((d) => !w.body.includes(`{${d}}`))
  if (missing) throw new UserError(`Please keep {${missing}} in the text. Without it the message leaves out something the person needs.`)
  return w
}
const showMessage = async (c: C, key: MessageKey, w: Wording) => {
  c.set('email', true)
  return c.html(compose(w, { ...examples(key), link: MESSAGES[key].button ? `${origin(c)}/example` : '' }, c.get('settings'), asLink(await emailLogo(c.env.DB, c.get('settings')))).html)
}
editor.get('/editor/emails', async (c) => {
  const [wording, changed, readers] = await Promise.all([wordings(c.env.DB), all<{ key: string }>(c.env.DB, 'SELECT key FROM messages'), one<{ n: number; asked: number }>(c.env.DB, 'SELECT COUNT(confirmed_at) AS n, COUNT(*) - COUNT(confirmed_at) AS asked FROM subscribers')])
  const keys = Object.keys(MESSAGES) as MessageKey[]
  return c.html(<Office c={c} title="Emails"><div class="page-head"><div><h1>Emails</h1><p class="muted">Every message the journal sends, in the Association's design. Open one to see it or change its wording.</p></div></div>
    {[...new Set(keys.map((k) => MESSAGES[k].group))].map((group) => <section class="panel"><h2>{group === 'Accounts' || group === 'Integrity' ? group : `To ${group.toLowerCase()}`}</h2>{group === 'Readers' && <p>{readers!.n} {readers!.n === 1 ? 'reader gets' : 'readers get'} new issues by email{readers!.asked > 0 && `, and ${readers!.asked} ${readers!.asked === 1 ? 'has' : 'have'} not confirmed yet`}. Readers sign up <a href="/alerts">on the site</a>. Up to {DAILY_ALERTS} emails about a new issue leave in a day, after all other mail.</p>}<ul class="bare entries">
      {keys.filter((k) => MESSAGES[k].group === group).map((k) => <li><h3><a class="title-link" href={`/editor/emails/${k}`}>{MESSAGES[k].name}</a> {changed.some((x) => x.key === k) && <span class="status act">Changed</span>}</h3><p class="muted">{wording(k).subject}</p></li>)}</ul></section>)}</Office>)
})
editor.get('/editor/emails/:key', async (c) => {
  const key = messageOf(c)
  const w = (await wordings(c.env.DB))(key)
  const changed = await one(c.env.DB, 'SELECT 1 FROM messages WHERE key = ?', key)
  return c.html(<Office c={c} title={MESSAGES[key].name}><nav class="crumbs" aria-label="Breadcrumb"><a href="/editor/emails">Emails</a></nav><div class="page-head"><h1>{MESSAGES[key].name}</h1></div>
    <div class="mail-editor"><div>
      <form method="post" class="panel fields"><Field label="Subject" name="subject" value={w.subject} max={200} /><Field label="Text" name="body" value={w.body} rows={14} max={10000} hint="Leave an empty line between paragraphs. A paragraph is left out when all its details are empty." />
        {MESSAGES[key].button && <Field label="Button" name="button" value={w.button} max={60} hint="The button always opens the right page for the person." />}
        <div class="row"><button class="button">Save</button><button class="button quiet" formaction={`/editor/emails/${key}/preview`} formtarget="preview">Preview changes</button></div></form>
      <section class="panel"><h2>Details you can use</h2><p>Write a detail in curly brackets, and each message shows the right one.</p><dl class="details">{detailsOf(key).map((d) => <div><dt class="mono">{`{${d}}`}</dt><dd>{DETAILS[d][0]}{(MESSAGES[key].needs as string[] | undefined)?.includes(d) && <strong> (must stay)</strong>}</dd></div>)}</dl></section>
      <div class="row space"><form method="post" action={`/editor/emails/${key}/example`}><button class="button quiet">Send me an example</button></form>{changed && <form method="post" action={`/editor/emails/${key}/restore`} data-confirm="Restore the original wording? Your changes will be lost."><button class="button danger">Restore the original</button></form>}</div>
    </div><iframe class="mail-preview" name="preview" title="Preview with example details" src={`/editor/emails/${key}/preview`}></iframe></div></Office>)
})
editor.get('/editor/emails/:key/preview', async (c) => { const key = messageOf(c); return showMessage(c, key, (await wordings(c.env.DB))(key)) })
editor.post('/editor/emails/:key/preview', async (c) => { const key = messageOf(c); return showMessage(c, key, await readWording(c, key)) })
editor.post('/editor/emails/:key/example', async (c) => {
  const key = messageOf(c)
  await mail(c.env.DB, me(c), key, { ...examples(key), name: nameOf(me(c)) }, MESSAGES[key].button ? origin(c) : '').run()
  return c.redirect(`/editor/emails/${key}?ok=example`, 303)
})
editor.post('/editor/emails/:key/restore', async (c) => {
  const key = messageOf(c)
  await run(c.env.DB, 'DELETE FROM messages WHERE key = ?', key)
  return c.redirect(`/editor/emails/${key}?ok=saved`, 303)
})
editor.post('/editor/emails/:key', async (c) => {
  const key = messageOf(c)
  const w = await readWording(c, key)
  await run(c.env.DB, 'INSERT INTO messages (key, subject, body, button, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET subject = excluded.subject, body = excluded.body, button = excluded.button, updated_at = excluded.updated_at', key, w.subject, w.body, w.button, now())
  return c.redirect(`/editor/emails/${key}?ok=saved`, 303)
})

// ---------- Settings ----------
const stopped = (m: { attempts: number }) => m.attempts >= MAX_ATTEMPTS
/** Messages to reviewers and editors are named by their kind only: their subject would tell an administrator what happens to their own paper. */
const open = (m: { template: string }) => isMessage(m.template) && ['Accounts', 'Authors', 'Readers'].includes(MESSAGES[m.template].group)
const subjectFor = (m: { template: string; subject: string }) => (open(m) || !isMessage(m.template) ? m.subject : MESSAGES[m.template].name)
const mailReturn = (c: C) => `${origin(c)}/editor/settings/mail/return`
editor.get('/editor/settings', async (c) => {
  const s: Settings = c.get('settings')
  const [box, stored, sections, queue, editors] = await Promise.all([mailbox(c.env), one<{ bytes: number; n: number; copied: number }>(c.env.DB, "SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS n, COUNT(NULLIF(copy, '')) AS copied FROM (SELECT size, backup_id AS copy FROM files UNION ALL SELECT size, backup_id FROM documents UNION ALL SELECT cover_size, cover_copy FROM issues WHERE cover_key <> '')"), all<Section & { position: number; open: number; editor_id: number | null }>(c.env.DB, 'SELECT * FROM sections ORDER BY position'), all<{ id: number; recipient: string; template: string; subject: string; attempts: number; last_error: string; created_at: string }>(c.env.DB, "SELECT id, recipient, template, subject, attempts, last_error, created_at FROM outbox WHERE sent_at IS NULL AND digest = '' ORDER BY attempts >= ? DESC, id DESC LIMIT 20", MAX_ATTEMPTS), all<User>(c.env.DB, 'SELECT * FROM users WHERE is_editor = 1 AND disabled = 0 ORDER BY family_name, given_name')])
  return c.html(<Office c={c} title="Settings"><div class="page-head"><h1>Settings</h1></div>
    <section class="panel"><h2>Email</h2>{box?.last_error && <p class="warning">Sending has stopped: {box.last_error}</p>}{!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET
      ? <p class="muted">To send email from Google Workspace, first add the secrets GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Cloudflare. In Google, the redirect address is <span class="mono" style="overflow-wrap:anywhere">{mailReturn(c)}</span></p>
      : box ? <><p>Sending as {c.env.MAIL_FROM} through the Google mailbox {box.address}, connected on {day(box.connected_at)}.</p><div class="card-actions"><form method="post" action="/editor/settings/mail/test"><button class="button">Send me a test email</button></form><a class="button quiet" href="/editor/settings/mail/connect">Connect again</a><form method="post" action="/editor/settings/mail/disconnect"><button class="button quiet">Disconnect</button></form></div></>
        : <><p>Sign in with the Workspace mailbox that should send the journal's email. The site gets permission to send, and cannot read any mail.</p><p><a class="button" href="/editor/settings/mail/connect">Connect Google mailbox</a></p></>}</section>
    <section class="panel"><h2>Sign in with Google</h2>{googleOn(c.env) ? <p>On. People can sign up and sign in with a Google account, or with an email address and password.</p>
      : <p class="muted">Off. The README explains how to turn it on. It needs its own Google client, open to every Google account, and the secrets GOOGLE_SIGNIN_CLIENT_ID and GOOGLE_SIGNIN_CLIENT_SECRET in Cloudflare. In Google, the redirect address is <span class="mono" style="overflow-wrap:anywhere">{origin(c)}/login/google/return</span></p>}</section>
    <section class="panel"><h2>File storage</h2><p>{Math.ceil(stored!.bytes / 1_000_000)} MB used of 1,000 MB on Cloudflare's free plan. Other sites in the same Cloudflare account share this limit.</p>{stored!.bytes > 800_000_000 && <p class="warning">Storage is almost full. When it is full, uploads fail. Move to Workers Paid, or to R2 storage, before then.</p>}
      <h3 class="space">Backup</h3>{box?.backup ? <>{box.backup_error && <p class="warning">{box.backup_error}</p>}<p>{stored!.copied} of {stored!.n} {stored!.n === 1 ? 'file is' : 'files are'} copied to the Google Drive of {box.address}. New files follow within minutes, and a file lost from this site is put back from its copy when someone opens it.</p>
        {box.data_error && <p class="warning">{box.data_error}</p>}<p>{box.data_at ? <>The database was last copied on {day(box.data_at)}.</> : 'The database has not been copied yet.'} This happens once on every day that the site is visited, and copies are kept for 30 days.</p>
        <div class="card-actions"><form method="post" action="/editor/settings/backup/run"><button class="button">Back up now</button></form>{box.backup_folder && <a class="button quiet" href={`https://drive.google.com/drive/folders/${box.backup_folder}`} rel="noopener">Open the folder</a>}<form method="post" action="/editor/settings/backup/stop" data-confirm="Stop the backup? Copies already in Google Drive stay there, but new files will not be copied."><button class="button quiet">Turn off</button></form></div></>
      : box ? <><p>Uploaded files and the database have no backup outside Cloudflare. Turn it on to copy every file, and the database once a day, to a private folder in the Google Drive of {box.address}. The site can see only the files it puts there.</p><p><a class="button" href="/editor/settings/backup/connect">Turn on backup</a></p></>
        : <p class="muted">Connect the Google mailbox first. Then uploaded files can be copied to its Google Drive.</p>}</section>
    <section class="panel"><h2>Export</h2><p>Download the journal's records in one JSON file: submissions, authors, reviews, decisions, issues, pages, people and settings. Passwords and sign-in keys are left out. Uploaded files are in the Google Drive folder instead, which Drive can download as one ZIP.</p><p class="muted">The file shows who reviewed what, so store it where only editors can open it.</p><p><a class="button quiet" href="/editor/settings/export">Download the records</a></p></section>
    <form method="post" class="panel fields">{SETTINGS.map((x) => <Field label={x.label} name={x.key} value={s[x.key]} rows={x.rows} max={2000} hint={x.hint} optional={!x.required} />)}
      <Field label="Kind of peer review" name="review_type" value={s.review_type || 'double'} options={Object.entries(REVIEW_TYPES)} hint="For new submissions. An editor can choose another kind for one paper before inviting reviewers. If you change it, also change the peer review policy under Content and the homepage labels." />
      <Check name="accepting" checked={s.accepting === '1'} label="Accept new submissions" /><Check name="launched" checked={s.launched === '1'} label="The journal is launched: let search engines list this site" /><div><button class="button">Save settings</button></div></form>
    <section class="panel"><h2>Sections</h2><p>New submissions go to the editor of their section. A section without one sends them to every editor, and so does a submission that its section's editor wrote. The sections the journal started with are translated already, so their Urdu fields can stay empty.</p><div class="stack">{[...sections, { id: 0, title: '', description: '', title_ur: '', description_ur: '', position: sections.length + 1, open: 1, editor_id: null }].map((x) => <form method="post" action={`/editor/settings/sections/${x.id || 'new'}`} class="pair" style="align-items:end"><Field label={x.id ? 'Title' : 'New section'} name="title" id={`sec-${x.id}`} value={x.title} /><Field label="Order" name="position" id={`pos-${x.id}`} type="number" value={x.position} min={0} /><Field label="Description" name="description" id={`desc-${x.id}`} value={x.description} max={300} optional /><Field label="Title in Urdu" name="title_ur" id={`sec-ur-${x.id}`} value={x.title_ur} max={100} optional /><Field label="Description in Urdu" name="description_ur" id={`desc-ur-${x.id}`} value={x.description_ur} max={300} optional /><Field label="Editor" name="editor" id={`ed-${x.id}`} value={x.editor_id ?? ''} optional options={[['', 'Every editor'], ...editors.map((e) => [e.id, `${e.given_name} ${e.family_name}`] as const)]} /><Check name="open" checked={!!x.open} label="Open for submissions" /><button class="button quiet">{x.id ? 'Save' : 'Add'}</button></form>)}</div></section>
    <section class="panel" id="waiting"><h2>Waiting email</h2>{queue.some(stopped) && <div class="warning row"><p>The site tried some messages {MAX_ATTEMPTS} times and has stopped. Put right what the last error says, then send them again. If a message holds a link to sign in or confirm an address, the link may have expired.</p><form method="post" action="/editor/settings/mail/again"><button class="button small">Send all of them again</button></form></div>}
      {queue.length ? <div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">Message</th><th scope="col">Created</th><th scope="col">Attempts</th><th scope="col">Last error</th></tr></thead><tbody>{queue.map((m) => <tr><th scope="row">{subjectFor(m)}{stopped(m) && <><br /><small class="muted">{open(m) ? `To ${m.recipient}` : 'To an editor, reviewer or copyeditor'}</small></>}</th><td class="mono">{day(m.created_at)}</td><td>{m.attempts}{stopped(m) && <> <span class="status bad">Stopped</span></>}</td>
        <td>{m.last_error}{stopped(m) && <div class="card-actions"><form method="post" action="/editor/settings/mail/again"><input type="hidden" name="message" value={m.id} /><button class="button small">Send again<span class="sr">: {subjectFor(m)}</span></button></form><form method="post" action="/editor/settings/mail/drop" data-confirm="Delete this message? The person will not get it."><input type="hidden" name="message" value={m.id} /><button class="button danger small">Delete<span class="sr">: {subjectFor(m)}</span></button></form></div>}</td></tr>)}</tbody></table></div> : <p class="muted">No messages are waiting.</p>}</section></Office>)
})
editor.post('/editor/settings', async (c) => {
  const f = await readForm(c)
  const values = SETTINGS.map((x) => { const v = text(f, x.key, x.label, { max: 2000, optional: !x.required }); return [x.key, x.check ? x.check(v) : v] as const })
  if (!isReviewType(f.review_type)) throw new UserError('Please choose a kind of review.')
  const next = [...values, ['review_type', f.review_type], ['accepting', f.accepting === '1' ? '1' : '0'], ['launched', f.launched === '1' ? '1' : '0']] as [string, string][]
  return c.redirect(`/editor/settings?ok=saved${await changeSettings(c, 'Settings', next)}`, 303)
})
/** Saves settings so that the change can be undone. Returns what the address needs to offer that. */
async function changeSettings(c: C, name: string, next: [string, string][]) {
  const old: Settings = c.get('settings')
  const undo = newUndo()
  const changed = next.filter(([k, v]) => old[k] !== undefined && old[k] !== v)
  await saveSettings(c.env.DB, next)
  if (!changed.length) return ''
  c.set('audit', `${name} changed: ${changed.map(([k]) => k).join(', ')}`)
  await undoable(c, undo, name, changed.map(([key, value]) => ({ do: 'set', table: 'settings', where: { key, value }, values: { value: old[key]! } }))).run()
  return `&undo=${undo}`
}
editor.get('/editor/settings/export', (c) => {
  c.set('audit', 'Records of the journal downloaded')
  const pieces = exportData(c.env.DB)
  const body = new ReadableStream<string>({ async pull(out) { const { done, value } = await pieces.next(); if (done) out.close(); else out.enqueue(value) } }).pipeThrough(new TextEncoderStream())
  return c.body(body, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'content-disposition': `attachment; filename="journal-records-${day(now())}.json"` })
})
editor.get('/editor/settings/mail/connect', async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) throw new UserError('Please add the Google secrets in Cloudflare first.')
  return c.redirect(consentUrl(c.env, mailReturn(c), await sessionProof(c, 'mailbox'), !!(await mailbox(c.env))?.backup))
})
editor.get('/editor/settings/backup/connect', async (c) => {
  if (!(await mailbox(c.env))) throw new UserError('Please connect the Google mailbox first.')
  return c.redirect(consentUrl(c.env, mailReturn(c), await sessionProof(c, 'backup'), true))
})
editor.post('/editor/settings/backup/run', async (c) => {
  // The copying starts by itself once this answer is sent
  await c.env.DB.batch([c.env.DB.prepare("UPDATE files SET backup_at = '' WHERE backup_id = ''"), c.env.DB.prepare("UPDATE issues SET cover_copy_at = '' WHERE cover_copy = ''"), c.env.DB.prepare("UPDATE documents SET backup_at = '' WHERE backup_id = ''"), c.env.DB.prepare("UPDATE settings SET value = '' WHERE key = 'last_data'")])
  return c.redirect('/editor/settings?ok=backingup', 303)
})
editor.post('/editor/settings/backup/stop', async (c) => {
  await run(c.env.DB, "UPDATE mailbox SET backup = 0, backup_error = '', data_error = ''")
  return c.redirect('/editor/settings?ok=saved', 303)
})
editor.get('/editor/settings/mail/return', async (c) => {
  const state = c.req.query('state') ?? ''
  const wantsBackup = await sameSecret(state, await sessionProof(c, 'backup'))
  if (!wantsBackup && !(await sameSecret(state, await sessionProof(c, 'mailbox')))) throw new UserError('This request was refused. Please reload the page and try again.', 403)
  if (!c.req.query('code')) throw new UserError('The mailbox was not connected, because Google permission was not given.')
  await connect(c.env, c.req.query('code')!, mailReturn(c), wantsBackup)
  c.set('audit', wantsBackup ? 'Backup to Google Drive turned on' : 'Google mailbox connected')
  // Send what was waiting, starting with the next page
  await c.env.DB.batch([c.env.DB.prepare("UPDATE outbox SET next_at = ? WHERE sent_at IS NULL AND undo = ''").bind(now()), c.env.DB.prepare("UPDATE settings SET value = '' WHERE key = 'last_queue'")])
  return c.redirect(`/editor/settings?ok=${wantsBackup ? 'backup' : 'mailbox'}`)
})
editor.post('/editor/settings/mail/test', async (c) => {
  await run(c.env.DB, "UPDATE outbox SET next_at = ? WHERE sent_at IS NULL AND attempts = 0 AND undo = ''", now())
  await mail(c.env.DB, me(c), 'test', {}, origin(c)).run()
  return c.redirect('/editor/settings?ok=testmail', 303)
})
/** Only messages that the site has given up on. The others are still being tried. */
const GIVEN_UP = `sent_at IS NULL AND digest = '' AND attempts >= ${MAX_ATTEMPTS}`
editor.post('/editor/settings/mail/again', async (c) => {
  const f = await readForm(c)
  const one = f.message === undefined ? null : Number(f.message) || 0
  const n = await run(c.env.DB, `UPDATE outbox SET attempts = 0, next_at = ?1, last_error = '' WHERE ${GIVEN_UP} AND (?2 IS NULL OR id = ?2)`, now(), one)
  if (!n) throw new UserError('This message is no longer waiting. Please reload the page.', 409)
  c.set('audit', `${n} ${n === 1 ? 'email' : 'emails'} sent again`)
  return c.redirect('/editor/settings?ok=mailagain', 303)
})
editor.post('/editor/settings/mail/drop', async (c) => {
  if (!(await run(c.env.DB, `DELETE FROM outbox WHERE ${GIVEN_UP} AND id = ?`, Number((await readForm(c)).message) || 0))) throw new UserError('This message is no longer waiting. Please reload the page.', 409)
  c.set('audit', 'An email that could not be sent was deleted')
  return c.redirect('/editor/settings?ok=saved', 303)
})
editor.post('/editor/settings/mail/disconnect', async (c) => {
  await disconnect(c.env)
  return c.redirect('/editor/settings?ok=saved', 303)
})
editor.post('/editor/settings/sections/:id', async (c) => {
  const f = await readForm(c)
  const chosen = text(f, 'editor', 'Editor', { optional: true })
  const editorOf = chosen ? await one<{ id: number }>(c.env.DB, 'SELECT id FROM users WHERE id = ? AND is_editor = 1 AND disabled = 0', Number(chosen) || 0) : null
  if (chosen && !editorOf) throw new UserError('Please choose an editor from the list.')
  const v = [text(f, 'title', 'Title', { max: 100 }), integer(text(f, 'position', 'Order'), 'Order', 0, 999), f.open === '1' ? 1 : 0, text(f, 'description', 'Description', { optional: true }), editorOf?.id ?? null, text(f, 'title_ur', 'Title in Urdu', { max: 100, optional: true }), text(f, 'description_ur', 'Description in Urdu', { optional: true })] as const
  if (c.req.param('id') === 'new') await run(c.env.DB, 'INSERT INTO sections (title, position, open, description, editor_id, title_ur, description_ur) VALUES (?, ?, ?, ?, ?, ?, ?)', ...v)
  else await run(c.env.DB, 'UPDATE sections SET title = ?, position = ?, open = ?, description = ?, editor_id = ?, title_ur = ?, description_ur = ? WHERE id = ?', ...v, id(c))
  return c.redirect('/editor/settings?ok=saved', 303)
})
