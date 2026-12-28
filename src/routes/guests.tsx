// Guest editors: the papers of their special issue, up to a recommendation. The journal's own editors decide.
import { Hono } from 'hono'
import { type App, type FileRow, type Issue, type Submission, UserError } from '../types'
import { guested, isEditor, toldAbout } from '../lib/access'
import { me, signedIn } from '../lib/auth'
import { all, authorsOf, issueName, logEvent, now, one } from '../lib/db'
import { drafted, draftOf, dropDraft } from '../lib/drafts'
import { id, readForm, text } from '../lib/form'
import { mail } from '../lib/mail'
import { date, day } from '../lib/text'
import { Files, Statements } from '../views/submission'
import { Field, names, origin, Page, STATUS, StatusTag, When } from '../views/ui'
import { DraftNote } from './drafts'
import { DECISIONS } from './office'
import { AdviceList, adviceOf, cancel, changeDue, inReview, invite, InviteForm, remind, Reviews, reviewsOf, TypeForm } from './reviewing'
import { reviewersFor } from '../lib/reviewers'

export const guests = new Hono<App>()
guests.use('/guest/*', signedIn)

guests.get('/guest/:id', async (c) => {
  const db = c.env.DB
  const u = me(c)
  const i = await one<Issue>(db, 'SELECT i.* FROM issues i JOIN guest_editors g ON g.issue_id = i.id AND g.user_id = ? WHERE i.id = ?', u.id, id(c))
  if (!i) throw new UserError('This issue was not found.', 404)
  const papers = await all<Submission & { done: number; waiting: number; late: number; advised: number; mine: number }>(db, `SELECT s.*,
    (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status = 'completed') AS done,
    (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted')) AS waiting,
    (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted') AND r.due_at < ?) AS late,
    EXISTS (SELECT 1 FROM advice a WHERE a.submission_id = s.id AND a.round = s.round) AS advised,
    (s.submitter_id = ? OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?)) AS mine
    FROM submissions s WHERE s.special_id = ? ORDER BY s.status IN ('submitted', 'in_review') DESC, s.updated_at DESC LIMIT 200`, now(), u.id, u.email, i.id)
  const next = (s: (typeof papers)[number]) => (!inReview(s) ? '' : s.advised ? 'The journal decides' : s.done >= 2 && !s.waiting ? 'Recommend a decision' : s.late ? 'Remind a reviewer' : s.waiting ? 'Wait for the reviews' : 'Invite reviewers')
  return c.html(<Page c={c} title={i.title || issueName(i)}><nav class="crumbs" aria-label="Breadcrumb"><a href="/dashboard">Dashboard</a></nav>
    <div class="page-head"><div><h1 dir="auto">{i.title || issueName(i)}</h1><p class="muted">{issueName(i)}. You are a guest editor.{!i.published_at && i.call_until && ` Authors can send papers until ${date(i.call_until)}.`}</p></div></div>
    <section class="panel"><h2>Papers</h2>{papers.length ? <div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">ID</th><th scope="col">Title</th><th scope="col">Status</th><th scope="col">Reviews</th><th scope="col">Next</th><th scope="col">Updated</th></tr></thead><tbody>
      {papers.map((s) => <tr><td class="mono">{s.id}</td><th scope="row" dir="auto">{s.mine ? <>{s.title}<br /><small class="muted">You are an author, so the journal's editors handle this.</small></> : <a href={`/guest/papers/${s.id}`}>{s.title}</a>}</th><td><StatusTag status={s.status} /></td><td>{s.mine ? '' : <>{s.done} done, {s.waiting} open</>}</td><td>{s.mine ? '' : next(s)}</td><td class="mono">{day(s.updated_at)}</td></tr>)}
    </tbody></table></div> : <p class="muted">No papers yet. You get an email when one arrives.</p>}{papers.length === 200 && <p class="muted">Only 200 papers are shown, those under review first.</p>}</section></Page>)
})

guests.get('/guest/papers/:id', async (c) => {
  const s = await guested(c)
  const db = c.env.DB
  const open = inReview(s)
  const [issue, people, files, reviews, advice, reviewers, draft] = await Promise.all([
    one<Issue>(db, 'SELECT * FROM issues WHERE id = ?', s.special_id), authorsOf(db, [s.id]), all<FileRow>(db, "SELECT * FROM files WHERE submission_id = ? AND kind = 'manuscript' ORDER BY id", s.id),
    reviewsOf(db, s), adviceOf(db, s), open ? reviewersFor(db, me(c), s) : [], open ? draftOf(c, `advice-${s.id}-${s.round}`) : null,
  ])
  const base = `/guest/papers/${s.id}`
  const mine = advice.find((a) => a.user_id === me(c).id && a.round === s.round)
  const done = new Set(reviews.filter((r) => r.status === 'completed').map((r) => r.reviewer_id)).size
  return c.html(<Page c={c} title={s.title}><nav class="crumbs" aria-label="Breadcrumb"><a href="/dashboard">Dashboard</a> / <a href={`/guest/${issue!.id}`}>{issue!.title || issueName(issue!)}</a></nav>
    <div class="page-head"><div><h1 dir="auto">{s.title}</h1><p class="muted">Submission {s.id} · round {s.round} · received <When at={s.submitted_at} /></p></div><StatusTag status={s.status} /></div>
    <div class="columns"><div class="stack">
      <Reviews base={base} reviews={reviews} />
      {open && <TypeForm s={s} asked />}
      {open && <InviteForm c={c} base={base} s={s} authors={people.get(s.id) ?? []} reviewers={reviewers} />}
      <AdviceList s={s} advice={advice} />
      {open ? <form method="post" action={`${base}/advice`} class="panel fields" data-draft={`advice-${s.id}-${s.round}`} data-confirm="Send this recommendation to the journal's editors?"><h2>{mine ? 'Change your recommendation' : 'Recommend a decision'}</h2><DraftNote draft={draft} />
        <p class="muted">An editor of the journal reads this, decides, and writes to the author. The author does not learn what you recommended.</p>
        {done < 2 && <p class="warning">{done === 1 ? 'Only one review is' : 'No reviews are'} complete. The peer review policy promises at least two before acceptance.</p>}
        <Field label="Recommendation" name="decision" value={drafted(draft, 'decision') ?? mine?.decision} options={[['', 'Choose…'], ...Object.entries(DECISIONS)]} />
        <Field label="Suggested message to the author" name="message" value={drafted(draft, 'message') ?? mine?.message} rows={10} max={20000} hint="The editor can use this as the decision letter, or change it." />
        <Field label="For the editors only" name="note" value={drafted(draft, 'note') ?? mine?.note} rows={4} max={5000} optional /><div><button class="button">Send recommendation</button></div></form>
        : <p class="panel muted">This paper is not under review now, so there is nothing to do here. Its status is: {STATUS[s.status][0].toLowerCase()}.</p>}
      <section class="panel prose"><h2>Abstract</h2><p class="keep" dir="auto">{s.abstract}</p>{s.title_alt && <><h3 dir="auto">{s.title_alt}</h3><p class="keep" dir="auto">{s.abstract_alt}</p></>}<p class="muted" dir="auto">{s.keywords}</p><h2>Declarations</h2><Statements s={s} />{s.note && <><h2>{s.round > 1 ? 'Response to the reviewers' : 'Note to the editor'}</h2><p class="keep" dir="auto">{s.note}</p></>}</section>
    </div><aside class="side" aria-label="Submission details">
      <section class="block"><h2>Files</h2><div><Files files={files} /></div></section>
      <section class="block"><h2>Authors</h2><ul>{(people.get(s.id) ?? []).map((a) => <li><strong>{a.given_name} {a.family_name}</strong><br /><span class="muted">{a.affiliation}</span></li>)}</ul></section>
      {isEditor(me(c)) && <a class="button quiet" href={`/editor/submissions/${s.id}`}>Open in the editorial office</a>}
    </aside></div></Page>)
})

guests.post('/guest/papers/:id/invite', async (c) => { const s = await guested(c); await invite(c, s); return c.redirect(`/guest/papers/${s.id}?ok=asked`, 303) })
guests.post('/guest/papers/:id/reviews/:review/remind', async (c) => { const s = await guested(c); await remind(c, s); return c.redirect(`/guest/papers/${s.id}?ok=reminded`, 303) })
guests.post('/guest/papers/:id/reviews/:review/due', async (c) => { const s = await guested(c); await changeDue(c, s); return c.redirect(`/guest/papers/${s.id}?ok=reviewmoved`, 303) })
guests.post('/guest/papers/:id/reviews/:review/cancel', async (c) => { const s = await guested(c); await cancel(c, s); return c.redirect(`/guest/papers/${s.id}?ok=cancelledreview`, 303) })

guests.post('/guest/papers/:id/advice', async (c) => {
  const s = await guested(c)
  const db = c.env.DB
  const f = await readForm(c)
  if (!inReview(s)) throw new UserError('This submission is not open for review.', 409)
  const decision = text(f, 'decision', 'Recommendation')
  if (!Object.hasOwn(DECISIONS, decision)) throw new UserError('Please choose a recommendation.')
  const message = text(f, 'message', 'Suggested message to the author', { max: 20000 })
  const note = text(f, 'note', 'For the editors only', { max: 5000, optional: true })
  const label = DECISIONS[decision as keyof typeof DECISIONS].toLowerCase()
  await db.batch([db.prepare(`INSERT INTO advice (submission_id, round, user_id, decision, message, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (submission_id, round, user_id) DO UPDATE SET decision = excluded.decision, message = excluded.message, note = excluded.note, created_at = excluded.created_at`).bind(s.id, s.round, me(c).id, decision, message, note, now()),
    dropDraft(c, `advice-${s.id}-${s.round}`), logEvent(db, s.id, me(c).id, `Guest editor recommends: ${label}`),
    ...(await toldAbout(db, s.id)).filter((e) => e.id !== me(c).id).map((e) => mail(db, e, 'advice', { title: s.title, recommendation: label }, `${origin(c)}/editor/submissions/${s.id}`))])
  return c.redirect(`/guest/papers/${s.id}?ok=advised`, 303)
})
