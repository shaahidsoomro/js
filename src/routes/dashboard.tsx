// The workspace of everyone who signs in: what waits for them, and one screen for each kind of work they do.
// Editors and the publisher have offices of their own. Here they see what waits there, and go there with one click.
import { Hono } from 'hono'
import type { FC, PropsWithChildren } from 'hono/jsx'
import type { App, C, Issue, Review, Submission, User } from '../types'
import { isEditor, openCalls } from '../lib/access'
import { me, signedIn } from '../lib/auth'
import { all, articles, issueName, now, one, publishedIssues } from '../lib/db'
import { documentsFor, stageOf } from '../lib/documents'
import { drafted, draftOf } from '../lib/drafts'
import { both, lang, t } from '../lib/i18n'
import { active } from '../plugins'
import { day, names, number } from '../lib/text'
import { type Task, Tasks } from '../views/office'
import { Page, pageTitle, STAGES, StatusTag, When } from '../views/ui'
import { officeTasks } from './editor'
import { RECOMMENDATIONS } from './workspace'

export const dashboard = new Hono<App>()
for (const path of ['/dashboard', '/dashboard/*']) dashboard.use(path, signedIn)

type Mine = Submission & { changed: string; views: number; downloads: number; fee: string | null }
type Asked = Review & { title: string; invited_at: string; certificate: number | null }
type Special = Issue & { open: number; ready: number; empty: number }
const DAY = 86_400_000
const ENDED = ['published', 'declined', 'withdrawn']

/** SQL: what the author may know. While a paper is with the reviewers, its own date of change would show when they were invited. */
const CHANGED = `CASE WHEN s.status IN ('submitted', 'in_review') THEN MAX(s.submitted_at, COALESCE((SELECT MAX(created_at) FROM decisions d WHERE d.submission_id = s.id), ''), COALESCE((SELECT MAX(created_at) FROM files f WHERE f.submission_id = s.id AND f.kind = 'manuscript'), '')) ELSE s.updated_at END`
const submissionsOf = (c: C) => all<Mine>(c.env.DB, `SELECT s.*, ${CHANGED} AS changed, (SELECT status FROM payments p WHERE p.submission_id = s.id) AS fee,
  (SELECT COALESCE(SUM(views), 0) FROM usage_daily u WHERE u.submission_id = s.id) AS views, (SELECT COALESCE(SUM(downloads), 0) FROM usage_daily u WHERE u.submission_id = s.id) AS downloads
  FROM submissions s WHERE submitter_id = ? ORDER BY changed DESC`, me(c).id)
const reviewsOf = (c: C) => all<Asked>(c.env.DB, "SELECT r.*, s.title, (SELECT k.id FROM certificates k WHERE k.submission_id = r.submission_id AND k.reviewer_id = r.reviewer_id AND k.round = r.round) AS certificate FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.reviewer_id = ? AND r.status <> 'cancelled' ORDER BY r.status IN ('invited', 'accepted') DESC, CASE WHEN r.status IN ('invited', 'accepted') THEN r.due_at END, r.completed_at DESC, r.due_at DESC", me(c).id)
const preparedOf = (c: C) => all<Submission>(c.env.DB, "SELECT * FROM submissions WHERE staff_id = ? AND status IN ('accepted', 'scheduled', 'published') ORDER BY updated_at", me(c).id)
/** Special issues the person edits, with the papers that wait for a recommendation or for reviewers. Their own papers do not count. */
const specialsOf = (c: C) => all<Special>(c.env.DB, `WITH p AS (SELECT s.id, s.special_id, (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status = 'completed') AS done,
    (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted')) AS waiting
    FROM submissions s WHERE s.special_id IS NOT NULL AND s.status IN ('submitted', 'in_review') AND NOT EXISTS (SELECT 1 FROM advice a WHERE a.submission_id = s.id AND a.round = s.round)
      AND s.submitter_id <> ?1 AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?2))
  SELECT i.*, (SELECT COUNT(*) FROM submissions s WHERE s.special_id = i.id AND s.status IN ('submitted', 'in_review')) AS open,
    (SELECT COUNT(*) FROM p WHERE special_id = i.id AND done >= 2 AND waiting = 0) AS ready, (SELECT COUNT(*) FROM p WHERE special_id = i.id AND done < 2 AND waiting = 0) AS empty
  FROM issues i JOIN guest_editors g ON g.issue_id = i.id WHERE g.user_id = ?1 ORDER BY i.published_at IS NULL DESC, i.id DESC`, me(c).id, me(c).email)

const toAnswer = (s: Submission) => s.status === 'accepted' && s.stage.endsWith('_author')
const owes = (c: C, s: Mine) => s.fee === 'due' && active(c.get('settings')).some((p) => p.id === 'fees')
const toPrepare = (s: Submission) => s.status === 'accepted' && (s.stage === 'copyediting' || s.stage === 'typesetting')
const waits = (r: Asked) => r.status === 'invited' || r.status === 'accepted'
const late = (r: Asked) => waits(r) && r.due_at < now()

/** What an author can do for a paper now, if anything. */
const steps = (c: C, s: Mine): { action: string; text: string } | null =>
  s.status === 'revisions' ? { action: t('Send your revision'), text: t('The editor has asked for changes. Read the letter, then send the new version.') }
    : toAnswer(s) ? { action: s.stage === 'proof_author' ? t('Check the proof') : t('Check the copyedited file'), text: t('Production goes on when you have answered.') }
      : owes(c, s) ? { action: t('Pay or ask for a waiver'), text: t('The publication fee is open.') } : null

/** Papers that are not finished. What needs the author comes first. */
const underWay = (c: C, mine: Mine[]) => mine.filter((s) => !ENDED.includes(s.status)).sort((a, b) => Number(!!steps(c, b)) - Number(!!steps(c, a)))

/** The parts of the workspace that this person has, with how much waits in each. */
interface Part { link: string; name: string; n: number }
const partsOf = (c: C, x: { mine: Mine[]; reviews: Asked[]; prepared: Submission[]; specials: Special[] }): Part[] => {
  const u = me(c)
  return [
    { link: '/dashboard/submissions', name: t('Your submissions'), n: x.mine.filter((s) => steps(c, s)).length },
    ...(u.is_reviewer || x.reviews.length ? [{ link: '/dashboard/reviews', name: t('Your reviews'), n: x.reviews.filter(waits).length }] : []),
    ...(u.is_copyeditor || x.prepared.length ? [{ link: '/dashboard/production', name: t('Copyediting and proofs'), n: x.prepared.filter(toPrepare).length }] : []),
    ...(x.specials.length ? [{ link: '/dashboard/special', name: t('Special issues'), n: x.specials.reduce((n, i) => n + i.ready + i.empty, 0) }] : []),
    { link: '/dashboard/reading', name: t('Reading'), n: 0 },
  ]
}
const load = async (c: C) => { const [mine, reviews, prepared, specials] = await Promise.all([submissionsOf(c), reviewsOf(c), preparedOf(c), specialsOf(c)]); return { mine, reviews, prepared, specials } }

const Desk: FC<PropsWithChildren<{ c: C; title: string; parts: Part[]; note?: string }>> = ({ c, title, parts, note, children }) => <Page c={c} title={title}>
  <div class="page-head"><div><h1>{title}</h1>{note && <p class="muted">{note}</p>}</div>{c.get('settings').accepting === '1' && <a class="button" href="/submit">{t('New submission')}</a>}</div>
  <nav class="tabs" aria-label={t('Your workspace')}><a href="/dashboard" aria-current={c.req.path === '/dashboard' ? 'page' : undefined}>{t('Overview')}</a>{parts.map((p) => <a href={p.link} aria-current={c.req.path === p.link ? 'page' : undefined}>{p.name}{p.n > 0 && <> <span class="count">{p.n}<span class="sr"> {t('waiting for you')}</span></span></>}</a>)}</nav>{children}</Page>

/** How far a paper has come. */
const Track: FC<{ s: Submission }> = ({ s }) => {
  const parts = [t('Received'), t('Peer review'), t('Production'), t('Published')]
  const at = { submitted: 0, in_review: 1, revisions: 1, accepted: 2, scheduled: 3, published: 4, declined: -1, withdrawn: -1 }[s.status]
  return at < 0 ? null : <ol class="track" aria-label={t('Progress')}>{parts.map((name, i) => <li class={i < at ? 'done' : undefined} aria-current={i === at ? 'step' : undefined}>{name}{i < at && <span class="sr">: {t('done')}</span>}</li>)}</ol>
}
/** Who has the paper now, without saying anything about reviewers. */
const nowWith = (s: Submission) => s.status === 'submitted' ? t('An editor reads it and decides whether it goes to reviewers.')
  : s.status === 'in_review' ? t('Reviewers are reading it. The editor writes to you when a decision is made.')
    : s.status === 'scheduled' ? t('It is ready and waits for its issue to be published.')
      : s.stage === 'ready' ? t('It is ready. The editor chooses its issue.') : t('The copyeditor is working on it. You will be asked to check the result.')
const Paper: FC<{ c: C; s: Mine }> = ({ c, s }) => { const step = steps(c, s); return <li><div class="paper-head"><h3><a class="title-link" href={`/submissions/${s.id}`} dir="auto">{s.title}</a></h3><StatusTag status={s.status} /></div><Track s={s} />
  <div class="paper-foot"><p class="muted">{step ? step.text : nowWith(s)} {t('Last change:')}{' '}<When at={s.changed} /></p>{step && <a class="button small" href={`/submissions/${s.id}`}>{step.action}<span class="sr">: {s.title}</span></a>}</div></li> }

const DueTag: FC<{ r: Asked }> = ({ r }) => {
  const left = Math.ceil((Date.parse(r.due_at) - Date.now()) / DAY)
  return <span class={`status ${late(r) ? 'bad' : left <= 7 ? 'act' : ''}`}>{late(r) ? t('Overdue') : left <= 1 ? t('Due within a day') : t('{n} days left', { n: left })}</span>
}
const Open: FC<{ r: Asked }> = ({ r }) => <li><div class="paper-head"><h3><a class="title-link" href={`/reviews/${r.id}`} dir="auto">{r.title}</a></h3><DueTag r={r} /></div>
  <div class="paper-foot"><p class="muted">{r.status === 'invited' ? t('Read the abstract, then accept or decline.') : t('You accepted this review.')} {t('Review due')}{' '}<When at={r.due_at} /></p><a class="button small" href={`/reviews/${r.id}`}>{r.status === 'invited' ? t('Reply') : t('Write the review')}<span class="sr">: {r.title}</span></a></div></li>

const Tiles: FC<{ items: [string, string | number][] }> = ({ items }) => <dl class={`tiles of-${items.length}`}>{items.map(([k, v]) => <div><dt>{k}</dt><dd>{typeof v === 'number' ? number(v) : v}</dd></div>)}</dl>
const More: FC<{ link: string; text: string }> = ({ link, text }) => <p class="more"><a href={link}>{text}</a></p>

/** The names of what this person does here. Everyone reads, and whoever has sent a paper is an author. */
const rolesOf = (u: User, x: Awaited<ReturnType<typeof load>>) => [
  u.is_admin && t('Administrator'), u.is_editor && t('Editor'), x.specials.length && t('Guest editor'), u.is_copyeditor && t('Copyeditor'), u.is_publisher && t('Publisher'), u.is_reviewer && t('Reviewer'), x.mine.length && t('Author'),
].filter((r) => typeof r === 'string')

dashboard.get('/dashboard', async (c) => {
  const u = me(c)
  const db = c.env.DB
  const [x, draft, office, papers, news] = await Promise.all([load(c), draftOf(c, 'submit'), isEditor(u) ? officeTasks(c) : null, u.is_publisher || u.is_admin ? documentsFor(db, !!u.is_admin) : [], reading(c, 3)])
  const parts = partsOf(c, x)
  const tasks: Task[] = []
  // The office speaks English only, so in Urdu one card stands for all of it
  if (office && lang() === 'en') tasks.push(...office)
  else if (office?.length) tasks.push({ title: t('Editorial office'), text: office.length === 1 ? t('One thing waits for you there.') : t('{n} things wait for you there.', { n: office.length }), action: t('Open the office'), link: '/editor', urgent: office.some((o) => o.urgent) })
  for (const r of x.reviews.filter(waits)) tasks.push({ title: r.status === 'invited' ? t('An invitation to review') : late(r) ? t('Your review is overdue') : t('A review to write'), text: r.title, action: r.status === 'invited' ? t('Reply') : t('Write the review'), link: `/reviews/${r.id}`, urgent: late(r) })
  for (const s of x.mine) { const step = steps(c, s); if (step) tasks.push({ title: step.action, text: s.title, action: t('Open it'), link: `/submissions/${s.id}` }) }
  for (const s of x.prepared.filter(toPrepare)) tasks.push({ title: s.stage === 'typesetting' ? t('A proof to prepare') : t('An article to copyedit'), text: s.title, action: t('Open it'), link: `/production/${s.id}` })
  for (const i of x.specials) {
    const name = both(i.title, i.title_ur) || issueName(i)
    if (i.ready) tasks.push({ title: i.ready === 1 ? t('A paper waits for your recommendation') : t('{n} papers wait for your recommendation', { n: i.ready }), text: name, action: t('See the papers'), link: `/guest/${i.id}` })
    if (i.empty) tasks.push({ title: i.empty === 1 ? t('A paper needs reviewers') : t('{n} papers need reviewers', { n: i.empty }), text: name, action: t('See the papers'), link: `/guest/${i.id}` })
  }
  const ending = papers.filter((d) => d.current && stageOf(d)).length
  if (ending && !isEditor(u)) tasks.push({ title: t('Documents to renew'), text: t('A document of the publisher has ended or ends soon.'), action: t('See the documents'), link: '/publisher/office/documents' })
  if (draft) tasks.push({ title: t('Unfinished submission'), text: drafted(draft, 'title') || t('No title yet'), action: t('Go on writing'), link: '/submit' })
  tasks.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent))
  const roles = rolesOf(u, x)
  const open = underWay(c, x.mine)
  const fresh = !roles.length && !draft
  return c.html(<Desk c={c} title={u.given_name ? t('Welcome, {name}', { name: u.given_name }) : t('Dashboard')} parts={parts} note={roles.join(' · ') || t('Reader')}>
    {fresh ? <section class="tasks-area" aria-labelledby="start"><h2 id="start">{t('Where would you like to start?')}</h2><ul class="tasks">
      <li><h3>{t('Read')}</h3><p>{t('Every article is free to read and download.')}</p><a class="button" href="/current">{t('Current issue')}</a></li>
      {c.get('settings').accepting === '1' && <li><h3>{t('Publish')}</h3><p>{t('Send a manuscript, and follow it here until it is published.')}</p><a class="button" href="/submit">{t('New submission')}</a></li>}
      <li><h3>{t('Review')}</h3><p>{t('Tell us your subjects, and editors can invite you.')}</p><a class="button" href="/profile">{t('Offer to review')}</a></li></ul></section> : <Tasks tasks={tasks.slice(0, 9)} />}
    <div class="columns"><div class="stack">
      {(!!u.is_publisher || isEditor(u)) && <section class="panel"><h2>{t('Your offices')}</h2><ul class="entries bare">
        {isEditor(u) && <li class="row between"><div><h3>{t('Editorial office')}</h3><p class="muted">{t('Submissions, reviewers, issues and the content of the site.')}</p></div><a class="button quiet" href="/editor">{t('Open the editorial office')}</a></li>}
        {!!u.is_publisher && <li class="row between"><div><h3>{t('Publisher office')}</h3><p class="muted">{t('The progress of the journal in numbers, and the publisher’s documents.')}</p></div><a class="button quiet" href="/publisher/office">{t('Open the publisher office')}</a></li>}</ul></section>}
      {x.reviews.length > 0 && <section class="panel"><h2>{t('Your reviews')}</h2>{x.reviews.some(waits) ? <ul class="entries bare">{x.reviews.filter(waits).slice(0, 3).map((r) => <Open r={r} />)}</ul> : <p class="muted">{t('Nothing at the moment. You get an email when an editor invites you.')}</p>}
        {x.reviews.filter((r) => r.certificate).slice(0, 1).map((r) => <p><a href={`/certificates/${r.certificate}`}>{t('Open your certificate')}</a> <span class="muted" dir="auto">{r.title}</span></p>)}<More link="/dashboard/reviews" text={t('All your reviews')} /></section>}
      {x.prepared.some((s) => s.status === 'accepted') && <section class="panel"><h2>{t('Copyediting and proofs')}</h2><ul class="entries bare">{x.prepared.filter((s) => s.status === 'accepted').slice(0, 5).map((s) => <Prepared s={s} />)}</ul><More link="/dashboard/production" text={t('All your articles')} /></section>}
      {x.specials.length > 0 && <section class="panel"><h2>{t('Special issues you edit')}</h2><Specials items={x.specials} /></section>}
      {x.mine.length > 0 && <section class="panel"><h2>{t('Your submissions')}</h2>{open.length ? <ul class="entries bare">{open.slice(0, 3).map((s) => <Paper c={c} s={s} />)}</ul> : <p class="muted">{t('Nothing is on its way at the moment.')}</p>}<More link="/dashboard/submissions" text={t('All your submissions')} /></section>}
      {fresh && <Latest news={news} />}
    </div><aside class="side" aria-label={t('News of the journal')}>{!fresh && <Latest news={news} small />}<News news={news} /><Account u={u} /></aside></div></Desk>)
})

// ---------- Author ----------
dashboard.get('/dashboard/submissions', async (c) => {
  const x = await load(c)
  const [open, published, closed] = [underWay(c, x.mine), x.mine.filter((s) => s.status === 'published'), x.mine.filter((s) => s.status === 'declined' || s.status === 'withdrawn')]
  const sum = (k: 'views' | 'downloads') => published.reduce((n, s) => n + s[k], 0)
  return c.html(<Desk c={c} title={t('Your submissions')} parts={partsOf(c, x)}>
    {x.mine.length ? <><Tiles items={[[t('On their way'), open.length], [t('Published'), published.length], [t('Abstract views'), sum('views')], [t('Downloads'), sum('downloads')]]} />
      <section class="panel"><h2>{t('On their way')}</h2>{open.length ? <ul class="entries bare">{open.map((s) => <Paper c={c} s={s} />)}</ul> : <p class="muted">{t('Nothing is on its way at the moment.')}</p>}</section>
      {published.length > 0 && <section class="panel"><h2>{t('Published')}</h2><div class="scroll" tabindex={0} role="region" aria-label={t('Published')}><table><thead><tr><th scope="col">{t('Title')}</th><th scope="col">{t('Published on')}</th><th scope="col" class="num">{t('Abstract views')}</th><th scope="col" class="num">{t('Downloads')}</th></tr></thead><tbody>
        {published.map((s) => <tr><th scope="row"><a href={`/article/${s.id}`} dir="auto">{s.title}</a><br /><small><a href={`/submissions/${s.id}`}>{t('Letters and files')}<span class="sr">: {s.title}</span></a></small></th><td class="mono">{s.published_at && day(s.published_at)}</td><td class="num">{number(s.views)}</td><td class="num">{number(s.downloads)}</td></tr>)}</tbody></table></div></section>}
      {closed.length > 0 && <section class="panel"><h2>{t('Closed')}</h2><ul class="entries bare">{closed.map((s) => <li class="row between"><a href={`/submissions/${s.id}`} dir="auto">{s.title}</a><StatusTag status={s.status} /></li>)}</ul></section>}</>
      : <section class="panel prose"><h2>{t('You have not submitted anything yet.')}</h2><p>{t('When you send a manuscript, you can follow each step here: peer review, revision, production and publication.')}</p>{c.get('settings').accepting === '1' && <p><a class="button" href="/submit">{t('New submission')}</a></p>}<p><a href="/p/guidelines">{t('Author guidelines')}</a></p></section>}</Desk>)
})

// ---------- Reviewer ----------
dashboard.get('/dashboard/reviews', async (c) => {
  const u = me(c)
  const x = await load(c)
  const [open, done, declined] = [x.reviews.filter(waits), x.reviews.filter((r) => r.status === 'completed'), x.reviews.filter((r) => r.status === 'declined')]
  const year = now().slice(0, 4)
  const missing = [!u.interests && t('your research interests, so that editors send you the right papers'), !u.orcid && t('your ORCID iD, which shows who you are'), !u.affiliation && t('your affiliation')].filter((m) => typeof m === 'string')
  return c.html(<Desk c={c} title={t('Your reviews')} parts={partsOf(c, x)}>
    {x.reviews.length > 0 && <Tiles items={[[t('Waiting for you'), open.length], [t('Completed'), done.length], [t('Completed this year'), done.filter((r) => r.completed_at?.startsWith(year)).length], [t('Certificates'), done.filter((r) => r.certificate).length]]} />}
    <div class="columns"><div class="stack">
      <section class="panel"><h2>{t('Waiting for you')}</h2>{open.length ? <ul class="entries bare">{open.map((r) => <Open r={r} />)}</ul> : <p class="muted">{u.is_reviewer ? t('Nothing at the moment. You get an email when an editor invites you.') : t('You are not on the list of reviewers. You can change this in your profile.')}</p>}</section>
      {done.length > 0 && <section class="panel"><h2>{t('Completed')}</h2><div class="scroll" tabindex={0} role="region" aria-label={t('Completed')}><table><thead><tr><th scope="col">{t('Manuscript')}</th><th scope="col">{t('Completed on')}</th><th scope="col">{t('Recommendation')}</th><th scope="col">{t('Certificate')}</th></tr></thead><tbody>
        {done.map((r) => <tr><th scope="row"><a href={`/reviews/${r.id}`} dir="auto">{r.title}</a></th><td class="mono">{r.completed_at && day(r.completed_at)}</td><td>{t(RECOMMENDATIONS[r.recommendation ?? ''] ?? '')}</td><td>{r.certificate ? <a href={`/certificates/${r.certificate}`}>{t('Certificate')}<span class="sr">: {r.title}</span></a> : <span class="muted">{t('Not issued yet')}</span>}</td></tr>)}</tbody></table></div></section>}
      {declined.length > 0 && <section class="panel"><h2>{t('Declined')}</h2><ul class="entries bare">{declined.map((r) => <li><a href={`/reviews/${r.id}`} dir="auto">{r.title}</a></li>)}</ul></section>}
    </div><aside class="side" aria-label={t('Your reviewer profile')}><section class="block"><h2>{t('Your reviewer profile')}</h2><div>
      <p><strong>{t('Research interests')}</strong><br /><span dir="auto">{u.interests || t('None given')}</span></p><p><strong>{t('People and institutions you should not review')}</strong><br /><span dir="auto">{u.conflicts || t('None given')}</span></p>
      {missing.length > 0 && <p>{t('Please add:')} {missing.join('; ')}.</p>}<p><a class="button quiet" href="/profile">{t('Change')}</a></p></div></section>
      {c.get('pages').some((p) => p.slug === 'peer-review') && <section class="block"><h2>{t('Good to know')}</h2><ul><li><a href="/p/peer-review">{t('How peer review works here')}</a></li></ul></section>}</aside></div></Desk>)
})

// ---------- Copyeditor ----------
const Prepared: FC<{ s: Submission }> = ({ s }) => <li class="row between"><div><h3><a class="title-link" href={`/production/${s.id}`} dir="auto">{s.title}</a></h3><p class="muted">{t('Last change:')}{' '}<When at={s.updated_at} /></p></div><span class={`status ${toPrepare(s) ? 'act' : s.stage === 'ready' ? 'good' : ''}`}>{t(STAGES[s.stage as keyof typeof STAGES] ?? '')}</span></li>
dashboard.get('/dashboard/production', async (c) => {
  const x = await load(c)
  const at = (f: (s: Submission) => boolean) => x.prepared.filter(f)
  const groups: [string, Submission[], string][] = [[t('Your turn'), at(toPrepare), t('Nothing is waiting for you.')], [t('With the author'), at(toAnswer), ''], [t('Ready for the editor'), at((s) => s.status === 'accepted' && s.stage === 'ready'), '']]
  const finished = at((s) => s.status !== 'accepted').reverse()
  return c.html(<Desk c={c} title={t('Copyediting and proofs')} parts={partsOf(c, x)} note={t('The article that has waited longest comes first.')}>
    <Tiles items={[[t('Your turn'), groups[0]![1].length], [t('With the author'), groups[1]![1].length], [t('Ready for the editor'), groups[2]![1].length], [t('Finished'), finished.length]]} />
    {groups.map(([name, items, none]) => (items.length > 0 || none) && <section class="panel"><h2>{name}</h2>{items.length ? <ul class="entries bare">{items.map((s) => <Prepared s={s} />)}</ul> : <p class="muted">{none}</p>}</section>)}
    {finished.length > 0 && <section class="panel"><h2>{t('Finished')}</h2><ul class="entries bare">{finished.slice(0, 50).map((s) => <li class="row between">{s.status === 'published' ? <a href={`/article/${s.id}`} dir="auto">{s.title}</a> : <span dir="auto">{s.title}</span>}<StatusTag status={s.status} /></li>)}</ul></section>}</Desk>)
})

// ---------- Guest editor ----------
const Specials: FC<{ items: Special[] }> = ({ items }) => <ul class="entries bare">{items.map((i) => <li class="row between"><div><h3><a class="title-link" href={`/guest/${i.id}`} dir="auto">{both(i.title, i.title_ur) || issueName(i)}</a></h3><p class="muted">{issueName(i)}{i.published_at ? <> · {t('Published')}</> : i.call_until ? <> · {t('Call open until')}{' '}<When at={i.call_until} /></> : null}</p></div>
  <span class="row">{i.open > 0 && <span class="status">{t('{n} under review', { n: i.open })}</span>}{i.ready > 0 && <span class="status act">{t('{n} for your recommendation', { n: i.ready })}</span>}{i.empty > 0 && <span class="status act">{t('{n} without reviewers', { n: i.empty })}</span>}</span></li>)}</ul>
dashboard.get('/dashboard/special', async (c) => {
  const x = await load(c)
  return c.html(<Desk c={c} title={t('Special issues you edit')} parts={partsOf(c, x)} note={t('You choose the reviewers and recommend. The journal’s editors decide.')}><section class="panel">{x.specials.length ? <Specials items={x.specials} /> : <p class="muted">{t('You do not edit a special issue at the moment.')}</p>}</section></Desk>)
})

// ---------- Reader ----------
/** What is new in the journal. */
async function reading(c: C, most: number) {
  const db = c.env.DB
  const [[issue], calls, announcements] = await Promise.all([publishedIssues(db), openCalls(db), all<{ id: number; title: string; title_ur: string; published_at: string }>(db, 'SELECT id, title, title_ur, published_at FROM announcements WHERE published_at <= ? ORDER BY published_at DESC LIMIT ?', now(), most)])
  return { issue, calls: calls.slice(0, most), announcements, latest: issue ? await articles(db, 's.issue_id = ?', [issue.id], `ORDER BY sec.position, s.id LIMIT ${most === 3 ? 3 : 30}`) : [] }
}
type Newest = Awaited<ReturnType<typeof reading>>
const Latest: FC<{ news: Newest; small?: boolean }> = ({ news: { issue, latest }, small }) => !issue ? null : small
  ? <section class="block"><h2>{issueName(issue)}</h2><ul>{latest.map((a) => <li><a href={`/article/${a.id}`} dir="auto">{a.title}</a></li>)}<li><a href="/current">{t('Current issue')}</a></li></ul></section>
  : <section class="panel"><h2>{t('Current issue')}: {issueName(issue)}</h2><ul class="entries bare">{latest.map((a) => <li><h3><a class="title-link" href={`/article/${a.id}`} dir="auto">{a.title}</a></h3><p class="muted" dir="auto">{names(a.authors)}</p></li>)}</ul></section>
const News: FC<{ news: Newest }> = ({ news: { calls, announcements } }) => <>
  {calls.length > 0 && <section class="block"><h2>{t('Calls for papers')}</h2><ul>{calls.map((i) => <li><a href="/calls" dir="auto">{both(i.title, i.title_ur)}</a><br /><small class="muted">{t('Call open until')}{' '}<When at={i.call_until!} /></small></li>)}</ul></section>}
  {announcements.length > 0 && <section class="block"><h2>{t('Announcements')}</h2><ul>{announcements.map((n) => <li><a href={`/announcements/${n.id}`} dir="auto">{pageTitle(n)}</a><br /><small class="muted"><When at={n.published_at} /></small></li>)}</ul></section>}</>
const Account: FC<{ u: User }> = ({ u }) => <section class="block"><h2>{t('Your account')}</h2><ul><li><a href="/profile">{t('Profile')}</a></li><li><a href="/profile/two-step">{t('Two-step sign-in')}</a>: {u.totp_on ? t('On') : t('Off')}</li><li><a href="/alerts">{t('New issues by email')}</a></li></ul></section>
dashboard.get('/dashboard/reading', async (c) => {
  const [x, news, signed] = await Promise.all([load(c), reading(c, 5), one(c.env.DB, 'SELECT 1 FROM subscribers WHERE email = ? AND confirmed_at IS NOT NULL', me(c).email)])
  return c.html(<Desk c={c} title={t('Reading')} parts={partsOf(c, x)}><div class="columns"><div class="stack">{news.issue ? <Latest news={news} /> : <p class="panel muted">{t('Articles will appear here when the first issue is published.')}</p>}</div>
    <aside class="side" aria-label={t('News of the journal')}><section class="block"><h2>{t('New issues by email')}</h2><div><p>{signed ? t('You get one email for each new issue.') : t('One email for each new issue, and nothing else.')}</p>{!signed && <a class="button quiet" href="/alerts">{t('Sign up')}</a>}</div></section>
      <section class="block"><h2>{t('Find articles')}</h2><ul><li><a href="/search">{t('Search')}</a></li><li><a href="/issues">{t('Archive')}</a></li></ul></section><News news={news} /></aside></div></Desk>)
})
