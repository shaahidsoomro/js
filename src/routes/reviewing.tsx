// Inviting and following reviewers: the same work for the journal's editors and for guest editors of a special issue
import type { FC } from 'hono/jsx'
import { type Advice, type C, type Review, type Submission, type User, UserError } from '../types'
import { isAuthor, isGuest, origin } from '../lib/access'
import { issueToken, me } from '../lib/auth'
import { all, commit, inDays, logEvent, move, now, one, run } from '../lib/db'
import { email, id, integer, readForm, text } from '../lib/form'
import { mail, nameOf, signed } from '../lib/mail'
import { lateReview, reminder } from '../lib/reminders'
import { mailDate } from '../lib/text'
import { newUndo, undoable } from '../lib/undo'
import { Field, When } from '../views/ui'
import { DECISIONS } from './office'
import { RECOMMENDATIONS } from './workspace'

export const inReview = (s: Submission) => s.status === 'submitted' || s.status === 'in_review'
type Listed = Review & { certificate: number | null; given_name: string; family_name: string }
type Reviewer = User & { active: number }
export type Advised = Advice & { name: string }

export const reviewsOf = (db: D1Database, s: Submission) => all<Listed>(db, 'SELECT r.*, u.given_name, u.family_name, (SELECT k.id FROM certificates k WHERE k.submission_id = r.submission_id AND k.reviewer_id = r.reviewer_id AND k.round = r.round) AS certificate FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.submission_id = ? ORDER BY r.round DESC, r.id', s.id)
/** People who may review this submission and have not been asked in this round. */
export const reviewersFor = (db: D1Database, s: Submission) => all<Reviewer>(db, `SELECT u.*, (SELECT COUNT(*) FROM reviews r WHERE r.reviewer_id = u.id AND r.status IN ('invited', 'accepted')) AS active FROM users u WHERE u.is_reviewer = 1 AND u.disabled = 0 AND u.id <> ?
  AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = ? AND a.email = u.email) AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.submission_id = ? AND r.reviewer_id = u.id AND r.round = ?)
  AND NOT EXISTS (SELECT 1 FROM guest_editors g WHERE g.issue_id = ? AND g.user_id = u.id) ORDER BY u.family_name LIMIT 500`, s.submitter_id, s.id, s.id, s.round, s.special_id)
export const adviceOf = (db: D1Database, s: Submission) => all<Advised>(db, "SELECT a.*, u.given_name || ' ' || u.family_name AS name FROM advice a JOIN users u ON u.id = a.user_id WHERE a.submission_id = ? ORDER BY a.round DESC, a.id DESC", s.id)

export const Reviews: FC<{ base: string; reviews: Listed[]; certify?: boolean }> = ({ base, reviews, certify }) => <section class="panel"><h2>Reviews</h2>
  {reviews.length ? <ul class="entries bare">{reviews.map((r) => <li>
    <div class="row"><strong>{r.given_name} {r.family_name}</strong><span class="muted">round {r.round}</span><span class={`status ${r.status === 'completed' ? 'good' : r.status !== 'cancelled' && r.status !== 'declined' && r.due_at < now() ? 'bad' : ''}`}>{r.status === 'completed' ? RECOMMENDATIONS[r.recommendation!] : { invited: 'Invited', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled' }[r.status]}</span>{(r.status === 'invited' || r.status === 'accepted') && <><span class="muted">due <When at={r.due_at} /></span><form method="post" action={`${base}/reviews/${r.id}/remind`}><button class="button quiet small">Remind<span class="sr">: {r.family_name}</span></button></form><form method="post" action={`${base}/reviews/${r.id}/cancel`} data-confirm="Cancel this review?"><button class="button danger small">Cancel</button></form></>}{certify && r.status === 'completed' && <a class="button quiet small" href={`${base}/reviews/${r.id}/certificate`}>{r.certificate ? 'Certificate issued' : 'Certificate'}<span class="sr">: {r.family_name}, round {r.round}</span></a>}</div>
    {r.status === 'completed' && <details><summary>Read review</summary><h3>For the author</h3><p class="keep prose">{r.comments_author}</p>{r.comments_editor && <><h3>Confidential</h3><p class="keep prose">{r.comments_editor}</p></>}{r.file_id && <p><a href={`/files/${r.file_id}`}>Attachment</a></p>}</details>}
  </li>)}</ul> : <p class="muted">No reviewers yet.</p>}
</section>

export const InviteForm: FC<{ c: C; base: string; reviewers: Reviewer[]; asked?: boolean }> = ({ c, base, reviewers, asked }) => <form method="post" action={`${base}/invite`} class="panel fields" data-go={asked ? '' : undefined}><h2>Invite a reviewer</h2>
  <Field label="Reviewer" name="reviewer" optional options={[['', 'Someone new (enter details below)'], ...reviewers.map((r) => [r.id, `${r.family_name}, ${r.given_name}${r.affiliation && `, ${r.affiliation}`}${r.active ? ` (${r.active} open)` : ''}`] as const)]} />
  <div class="pair"><Field label="Given name" name="given_name" optional max={100} /><Field label="Family name" name="family_name" optional max={100} /><Field label="Email" name="email" type="email" optional /></div>
  <Field label="Days to complete" name="days" type="number" value={c.get('settings').review_days || 28} min={3} /><div><button class="button">Invite this reviewer</button></div></form>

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
    if (reviewer && !reviewer.verified_at) link = `${origin(c)}/reset?token=${await issueToken(db, reviewer.id, 'password', Math.min(days, 30))}`
  }
  if (!reviewer) throw new UserError('This person cannot review at the moment.')
  if (await isAuthor(db, reviewer, s)) throw new UserError('This person is an author of the submission.')
  if (await isGuest(db, reviewer, s)) throw new UserError('This person is a guest editor of the special issue, so someone else should review.')
  const review = await one<{ id: number }>(db, 'INSERT INTO reviews (submission_id, reviewer_id, round, due_at, invited_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id', s.id, reviewer.id, s.round, inDays(days), now())
  if (!review) throw new UserError('This person has already been invited for this round.', 409)
  const undo = keeps(c)
  // The submission stays in review, because someone else may have been invited since
  await commit(db, [move(db, s.id, ['submitted', 'in_review'], 'in_review'), ...(undo ? [undoable(c, undo, `Invitation of ${nameOf(reviewer)}`, [{ do: 'remove', table: 'reviews', where: { id: review.id, status: 'invited' } }], s.id)] : []), logEvent(db, s.id, me(c).id, `Reviewer invited: ${nameOf(reviewer)}`),
    mail(db, reviewer, 'invitation', { title: s.title, id: String(s.id), ...signed(me(c)), respond_by: mailDate(inDays(Math.min(days, 7))), due: mailDate(inDays(days)), abstract: s.abstract, password_link: link }, `${origin(c)}/reviews/${review.id}`, undo)])
  return undo
}

export async function remind(c: C, s: Submission) {
  const db = c.env.DB
  const r = await lateReview(db, id(c, 'review'), s.id)
  if (!r || (r.status !== 'invited' && r.status !== 'accepted')) throw new UserError('This review is no longer open.', 409)
  if (!(await run(db, 'UPDATE reviews SET reminded_at = ? WHERE id = ? AND (reminded_at IS NULL OR reminded_at < ?)', now(), r.id, inDays(-1)))) throw new UserError('This person was already reminded in the last 24 hours.', 409)
  await db.batch([await reminder(db, origin(c), r, r.status === 'invited' ? 'review_unanswered' : r.due_at < now() ? 'review_late' : 'review_due'), logEvent(db, s.id, me(c).id, `Reminder sent: ${r.given_name} ${r.family_name}`)])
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
