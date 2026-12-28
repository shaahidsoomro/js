// Inviting and following reviewers: the same work for the journal's editors and for guest editors of a special issue
import type { FC } from 'hono/jsx'
import { type Advice, type Author, type C, type Review, type Submission, type User, UserError } from '../types'
import { isAuthor, isGuest, origin } from '../lib/access'
import { issueToken, me } from '../lib/auth'
import { all, authorsOf, commit, inDays, logEvent, move, now, one, run } from '../lib/db'
import { email, id, integer, readForm, text } from '../lib/form'
import { mail, nameOf, signed } from '../lib/mail'
import { lateReview, reminder } from '../lib/reminders'
import { answersOf, DECLINE_REASONS, inLetters, isReviewType, REVIEW_MEANS, REVIEW_TYPES } from '../lib/review'
import { conflictsOf, type Known, knownFor, matching, percent, rates } from '../lib/reviewers'
import { day, fromPakistan, inPakistan, mailDate } from '../lib/text'
import { newUndo, undoable } from '../lib/undo'
import { Check, Field, When } from '../views/ui'
import { DECISIONS } from './office'
import { RECOMMENDATIONS } from './workspace'

export const inReview = (s: Submission) => s.status === 'submitted' || s.status === 'in_review'
type Listed = Review & { certificate: number | null; given_name: string; family_name: string }
export type Advised = Advice & { name: string }

export const reviewsOf = (db: D1Database, s: Submission) => all<Listed>(db, 'SELECT r.*, u.given_name, u.family_name, (SELECT k.id FROM certificates k WHERE k.submission_id = r.submission_id AND k.reviewer_id = r.reviewer_id AND k.round = r.round) AS certificate FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.submission_id = ? ORDER BY r.round DESC, r.id', s.id)
export const adviceOf = (db: D1Database, s: Submission) => all<Advised>(db, "SELECT a.*, u.given_name || ' ' || u.family_name AS name FROM advice a JOIN users u ON u.id = a.user_id WHERE a.submission_id = ? ORDER BY a.round DESC, a.id DESC", s.id)

export const Reviews: FC<{ base: string; reviews: Listed[]; certify?: boolean }> = ({ base, reviews, certify }) => <section class="panel"><h2>Reviews</h2>
  {reviews.length ? <ul class="entries bare">{reviews.map((r) => <li>
    <div class="row"><strong>{r.given_name} {r.family_name}</strong><span class="muted">round {r.round}</span><span class={`status ${r.status === 'completed' ? 'good' : r.status !== 'cancelled' && r.status !== 'declined' && r.due_at < now() ? 'bad' : ''}`}>{r.status === 'completed' ? RECOMMENDATIONS[r.recommendation!] : { invited: 'Invited', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled' }[r.status]}</span>{(r.status === 'invited' || r.status === 'accepted') && <><span class="muted">due <When at={r.due_at} /></span><form method="post" action={`${base}/reviews/${r.id}/remind`}><button class="button quiet small">Remind<span class="sr">: {r.family_name}</span></button></form><form method="post" action={`${base}/reviews/${r.id}/cancel`} data-confirm="Cancel this review?"><button class="button danger small">Cancel</button></form></>}{certify && r.status === 'completed' && <a class="button quiet small" href={`${base}/reviews/${r.id}/certificate`}>{r.certificate ? 'Certificate issued' : 'Certificate'}<span class="sr">: {r.family_name}, round {r.round}</span></a>}</div>
    {(r.status === 'invited' || r.status === 'accepted') && <details><summary>Change the date<span class="sr"> for {r.family_name}</span></summary><form method="post" action={`${base}/reviews/${r.id}/due`} class="fields space"><Field label="New date" name={`due_${r.id}`} type="date" value={day(r.due_at > now() ? r.due_at : inDays(14))} hint="The reviewer gets an email, and the reminders follow the new date." /><div><button class="button quiet">Save the new date</button></div></form></details>}
    {r.status === 'declined' && r.decline_reason && <p class="muted">Reason: {DECLINE_REASONS[r.decline_reason]?.replace('I have a conflict', 'a conflict').replace('I have no', 'no').replace('It is outside my', 'outside their')}</p>}
    {r.status === 'completed' && <details><summary>Read review</summary>{answersOf(r).length > 0 && <dl class="facts prose">{answersOf(r).map((x) => <><dt><strong>{x.q}</strong>{!x.author && <span class="muted"> (only for editors)</span>}</dt><dd class="left keep" dir="auto">{x.a}</dd></>)}</dl>}<h3>For the author</h3><p class="keep prose">{r.comments_author}</p>{r.comments_editor && <><h3>Confidential</h3><p class="keep prose">{r.comments_editor}</p></>}{r.file_id && <p><a href={`/files/${r.file_id}`}>Attachment</a></p>}</details>}
  </li>)}</ul> : <p class="muted">No reviewers yet.</p>}
</section>

/** Says who knows whom. The kind of review can be changed until the first reviewer is asked. */
export const TypeForm: FC<{ s: Submission; base?: string; asked: boolean }> = ({ s, base, asked }) => <section class="panel"><h2>Kind of review</h2><p>{REVIEW_MEANS[s.review_type]}</p>
  {base && inReview(s) && (asked ? <p class="muted">This can no longer be changed, because a reviewer has been asked on these terms.</p> : <details><summary>Change it for this submission</summary><form method="post" action={`${base}/review-type`} class="fields space"><Field label="Kind of review" name="review_type" value={s.review_type} options={Object.entries(REVIEW_TYPES)} hint="Tell the author if this differs from what the journal promises. It is fixed once you invite the first reviewer." /><div><button class="button quiet">Save</button></div></form></details>)}</section>

export const InviteForm: FC<{ c: C; base: string; s: Submission; authors: Author[]; reviewers: Known[]; asked?: boolean }> = ({ c, base, s, authors, reviewers, asked }) => {
  const people = reviewers.map((r) => ({ r, fit: matching(r, s), conflicts: conflictsOf(r, authors), n: rates(r) })).sort((a, b) => Number(!!a.conflicts.length) - Number(!!b.conflicts.length) || b.fit - a.fit)
  const suited = people.filter((p) => p.fit && !p.conflicts.length).slice(0, 5)
  const doubtful = people.filter((p) => p.conflicts.length).slice(0, 20)
  return <form method="post" action={`${base}/invite`} class="panel fields" data-go={asked ? '' : undefined}><h2>Invite a reviewer</h2>
    <Field label="Reviewer" name="reviewer" optional options={[['', 'Someone new (enter details below)'], ...people.map(({ r, fit, conflicts, n }) => [r.id, [`${r.family_name}, ${r.given_name}${r.affiliation && `, ${r.affiliation}`}`, ...(fit ? ['fits the subject'] : []), ...(r.active ? [`${r.active} open`] : []), ...(n.accepts === null ? [] : [`accepts ${n.accepts}%`]), ...(r.before ? [`${r.before} this round`] : []), ...(conflicts.length ? ['possible conflict'] : [])].join(' · ')] as const)]} hint="Those whose interests match the title and keywords come first." />
    {suited.length > 0 && <details><summary>Compare those who fit best</summary><div class="space"><ReviewerTable people={suited.map((p) => p.r)} /></div></details>}
    {doubtful.length > 0 && <details><summary>Possible conflicts ({people.filter((p) => p.conflicts.length).length})</summary><ul class="entries bare">{doubtful.map(({ r, conflicts }) => <li><strong>{nameOf(r)}</strong>: {conflicts.join('; ')}</li>)}</ul></details>}
    <div class="pair"><Field label="Given name" name="given_name" optional max={100} /><Field label="Family name" name="family_name" optional max={100} /><Field label="Email" name="email" type="email" optional /></div>
    <Field label="Days to complete" name="days" type="number" value={c.get('settings').review_days || 28} min={3} />
    <Check name="despite" label="Invite this person even if there is a possible conflict" /><div><button class="button">Invite this reviewer</button></div></form>
}
export const ReviewerTable: FC<{ people: Known[] }> = ({ people }) => <div class="scroll" tabindex={0} role="region" aria-label="Reviewers"><table><thead><tr><th scope="col">Name</th><th scope="col">Interests</th><th scope="col">Open now</th><th scope="col">Done</th><th scope="col">Answers</th><th scope="col">Accepts</th><th scope="col">On time</th><th scope="col">Days</th><th scope="col">Last asked</th></tr></thead><tbody>
  {people.map((r) => { const n = rates(r); return <tr><th scope="row"><a href={`/editor/reviewers/${r.id}`}>{r.family_name}, {r.given_name}</a>{r.identity_how && <> <span class="status good">Confirmed</span></>}<br /><small class="muted">{r.affiliation}</small>{r.conflicts && <><br /><small>Conflicts: {r.conflicts}</small></>}</th><td dir="auto">{r.interests}</td><td class="num">{r.active}</td><td class="num">{r.done}</td><td class="num">{percent(n.answers)}</td><td class="num">{percent(n.accepts)}</td><td class="num">{percent(n.onTime)}</td><td class="num">{n.days ?? '–'}</td><td class="mono">{r.last ? day(r.last) : 'Never'}</td></tr> })}
</tbody></table></div>

/** What guest editors advised. `use` offers to start the decision from it. */
export const AdviceList: FC<{ s: Submission; advice: Advised[]; use?: boolean }> = ({ s, advice, use }) => advice.length ? <section class="panel"><h2>Recommendations of guest editors</h2><ul class="entries bare">{advice.map((a) => <li>
  <div class="row"><strong>{a.name}</strong><span class="muted">round {a.round} · <When at={a.created_at} /></span><span class="status act">{DECISIONS[a.decision]}</span></div>
  <h3>Suggested message to the author</h3><p class="keep prose">{a.message}</p>{a.note && <><h3>For the editors only</h3><p class="keep prose">{a.note}</p></>}
  {use && a.round === s.round && <p><a class="button quiet small" href={`/editor/submissions/${s.id}?do=${a.decision}&advice=${a.id}`}>Start the decision from this<span class="sr">: {a.name}</span></a></p>}</li>)}</ul></section> : null

/** Editors of the journal can take an invitation or a cancellation back. Guest editors have no undo list, so their email leaves at once. */
const keeps = (c: C) => (c.req.path.startsWith('/editor/') ? newUndo() : '')

/** Invite someone. Returns the key that undoes it, if there is one. */
export async function invite(c: C, s: Submission) {
  const f = await readForm(c)
  const db = c.env.DB
  if (!inReview(s)) throw new UserError('This submission is not open for review.', 409)
  const days = integer(text(f, 'days', 'Days to complete'), 'Days to complete', 3, 180)
  const chosen = text(f, 'reviewer', 'Reviewer', { optional: true })
  let reviewer: User | null
  let link = ''
  if (chosen) reviewer = await one<User>(db, 'SELECT * FROM users WHERE id = ? AND is_reviewer = 1 AND disabled = 0', integer(chosen, 'Reviewer', 1, Number.MAX_SAFE_INTEGER))
  else {
    const address = email(text(f, 'email', 'Email'))
    const person = [text(f, 'given_name', 'Given name', { max: 100 }), text(f, 'family_name', 'Family name', { max: 100 })] as const
    // Checked before an account is created for them
    if (await isAuthor(db, { id: 0, email: address }, s)) throw new UserError('This person is an author of the submission.')
    await run(db, 'INSERT INTO users (email, given_name, family_name, is_reviewer, created_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT (email) DO UPDATE SET is_reviewer = 1', address, ...person, now())
    reviewer = await one<User>(db, 'SELECT * FROM users WHERE email = ? AND disabled = 0', address)
  }
  if (!reviewer) throw new UserError('This person cannot review at the moment.')
  if (await isAuthor(db, reviewer, s)) throw new UserError('This person is an author of the submission.')
  if (await isGuest(db, reviewer, s)) throw new UserError('This person is a guest editor of the special issue, so someone else should review.')
  const conflicts = conflictsOf(await knownFor(db, me(c), s, reviewer.id), (await authorsOf(db, [s.id])).get(s.id) ?? [])
  if (conflicts.length && f.despite !== '1') throw new UserError(`${nameOf(reviewer)} may have a conflict of interest: ${conflicts.join('; ')}. To invite this person anyway, tick the box above the button.`, 409)
  // Someone who declined, or whose review was cancelled, can be asked again. Why they declined stays known
  const before = await one<Record<string, string | number | null> & { id: number; status: string }>(db, 'SELECT id, status, due_at, invited_at, reminded_at, late_reminders, asked_again FROM reviews WHERE submission_id = ? AND reviewer_id = ? AND round = ?', s.id, reviewer.id, s.round)
  const review = await one<{ id: number }>(db, `INSERT INTO reviews (submission_id, reviewer_id, round, due_at, invited_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (submission_id, reviewer_id, round) DO UPDATE SET status = 'invited', due_at = excluded.due_at, invited_at = excluded.invited_at, reminded_at = NULL, late_reminders = 0, asked_again = 0 WHERE status IN ('declined', 'cancelled') RETURNING id`, s.id, reviewer.id, s.round, inDays(days), now())
  if (!review) throw new UserError('This person has already been invited for this round.', 409)
  // Also for someone from the list who has never signed in
  if (!reviewer.verified_at) link = `${origin(c)}/reset?token=${await issueToken(db, reviewer.id, 'password', Math.min(days, 30))}`
  const undo = keeps(c)
  const { id: _, ...values } = before ?? { id: 0 }
  const where = { id: review.id, status: 'invited' }
  // The submission stays in review, because someone else may have been invited since
  try { await commit(db, [move(db, s.id, ['submitted', 'in_review'], 'in_review'), ...(undo ? [undoable(c, undo, `Invitation of ${nameOf(reviewer)}`, [before ? { do: 'set', table: 'reviews', where, values } : { do: 'remove', table: 'reviews', where }], s.id)] : []), logEvent(db, s.id, me(c).id, `Reviewer invited${before ? ' again' : ''}: ${nameOf(reviewer)}${conflicts.length ? ` (despite: ${conflicts.join('; ')})` : ''}`),
    mail(db, reviewer, 'invitation', { title: s.title, id: String(s.id), ...inLetters(s.review_type), ...signed(me(c)), respond_by: mailDate(inDays(Math.min(days, 7))), due: mailDate(inDays(days)), abstract: s.abstract, password_link: link }, `${origin(c)}/reviews/${review.id}`, undo)]) } catch (e) {
    // The author withdrew at the same moment, or something else failed: nobody is invited to a paper that has moved on
    await (before ? run(db, `UPDATE reviews SET ${Object.keys(values).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(values), review.id) : run(db, 'DELETE FROM reviews WHERE id = ?', review.id))
    throw e
  }
  return undo
}

/** Change the kind of review, unless someone was asked already: the check and the change are one step. */
export async function changeType(c: C, s: Submission) {
  const type = (await readForm(c)).review_type
  if (!isReviewType(type)) throw new UserError('Please choose a kind of review.')
  if (!inReview(s) || !(await run(c.env.DB, 'UPDATE submissions SET review_type = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.submission_id = submissions.id)', type, s.id))) throw new UserError('The kind of review can no longer be changed, because a reviewer has been asked.', 409)
  await logEvent(c.env.DB, s.id, me(c).id, `Kind of review: ${REVIEW_TYPES[type]}`).run()
}

export async function remind(c: C, s: Submission) {
  const db = c.env.DB
  const r = await lateReview(db, id(c, 'review'), s.id)
  if (!r || (r.status !== 'invited' && r.status !== 'accepted')) throw new UserError('This review is no longer open.', 409)
  if (!(await run(db, 'UPDATE reviews SET reminded_at = ? WHERE id = ? AND (reminded_at IS NULL OR reminded_at < ?)', now(), r.id, inDays(-1)))) throw new UserError('This person was already reminded in the last 24 hours.', 409)
  await db.batch([await reminder(db, origin(c), r, r.status === 'invited' ? 'review_unanswered' : r.due_at < now() ? 'review_late' : 'review_due'), logEvent(db, s.id, me(c).id, `Reminder sent: ${r.given_name} ${r.family_name}`)])
}

/** Give a reviewer more time, or less. */
export async function changeDue(c: C, s: Submission) {
  const db = c.env.DB
  const r = await lateReview(db, id(c, 'review'), s.id)
  if (!r || (r.status !== 'invited' && r.status !== 'accepted')) throw new UserError('This review is no longer open.', 409)
  const on = text(await readForm(c), `due_${r.id}`, 'New date')
  // The whole day counts, in Pakistan
  const due = fromPakistan(on, '23:59')
  if (!due || on < inPakistan(new Date()).date || due > inDays(181)) throw new UserError('Please choose a day from today, within the next 180 days.')
  // The reminders start again for the new date
  const reminders = await one<Record<string, string | number | null>>(db, 'SELECT due_at, reminded_at, late_reminders FROM reviews WHERE id = ?', r.id)
  if (!(await run(db, "UPDATE reviews SET due_at = ?, late_reminders = 0 WHERE id = ? AND status = ? AND due_at = ?", due, r.id, r.status, r.due_at))) throw new UserError('This review has changed since you opened it. Please reload the page.', 409)
  const undo = keeps(c)
  await db.batch([...(undo ? [undoable(c, undo, `New date for ${r.given_name} ${r.family_name}`, [{ do: 'set', table: 'reviews', where: { id: r.id, status: r.status, due_at: due }, values: reminders! }], s.id)] : []), logEvent(db, s.id, me(c).id, `Review by ${r.given_name} ${r.family_name} now due ${on}`),
    mail(db, r, 'review_moved', { title: s.title, id: String(s.id), due: mailDate(due) }, `${origin(c)}/reviews/${r.id}`, undo)])
  return undo
}

/** Cancel a review. Returns the key that undoes it, if there is one. */
export async function cancel(c: C, s: Submission) {
  const db = c.env.DB
  const before = await one<{ status: string }>(db, "SELECT status FROM reviews WHERE id = ? AND submission_id = ? AND status IN ('invited', 'accepted')", id(c, 'review'), s.id)
  const r = before && await one<{ id: number; reviewer_id: number }>(db, "UPDATE reviews SET status = 'cancelled' WHERE id = ? AND status = ? RETURNING id, reviewer_id", id(c, 'review'), before.status)
  if (!before || !r) throw new UserError('This review is no longer open.', 409)
  const undo = keeps(c)
  const reviewer = (await one<User>(db, 'SELECT * FROM users WHERE id = ?', r.reviewer_id))!
  await db.batch([logEvent(db, s.id, me(c).id, 'Review cancelled'), ...(undo ? [undoable(c, undo, `Cancelled review by ${nameOf(reviewer)}`, [{ do: 'check', table: 'submissions', where: { id: s.id, status: s.status, round: s.round } }, { do: 'set', table: 'reviews', where: { id: r.id, status: 'cancelled' }, values: { status: before.status } }], s.id)] : []), mail(db, reviewer, 'review_cancelled', { title: s.title }, '', undo)])
  return undo
}
