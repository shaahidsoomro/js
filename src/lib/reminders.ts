import { issueToken } from './auth'
import { all, inDays, now } from './db'
import { mail } from './mail'
import type { MessageKey } from './messages'
import { mailDate } from './text'

interface Late { id: number; submission_id: number; due_at: string; title: string; user: number; email: string; given_name: string; family_name: string; verified_at: string | null }
const DETAILS = `r.id, r.submission_id, r.due_at, s.title, u.id AS user, u.email, u.given_name, u.family_name, u.verified_at FROM reviews r JOIN submissions s ON s.id = r.submission_id JOIN users u ON u.id = r.reviewer_id`

/** One reminder. Someone who has never signed in also gets a new link, because the first one expires. */
export async function reminder(db: D1Database, site: string, r: Late, key: Extract<MessageKey, 'review_due' | 'review_late' | 'review_unanswered'>) {
  const link = key === 'review_unanswered' && !r.verified_at && site ? `${site}/reset?token=${await issueToken(db, r.user, 'password', 14)}` : ''
  return mail(db, r, key, { title: r.title, id: String(r.submission_id), due: mailDate(r.due_at), ...(key === 'review_unanswered' && { password_link: link }) }, site && `${site}/reviews/${r.id}`)
}
export const lateReview = async (db: D1Database, review: number, submission: number) =>
  (await all<Late & { status: string; reminded_at: string | null }>(db, `SELECT r.status, r.reminded_at, ${DETAILS} WHERE r.id = ? AND r.submission_id = ?`, review, submission))[0]

/**
 * The reminders of one day: once three days before the deadline, once to people who have not answered
 * an invitation for a week, and up to three times after the deadline, at least five days apart.
 */
export async function remindReviewers(db: D1Database, site: string) {
  const find = async (where: string, ...values: string[]) => all<Late>(db, `SELECT ${DETAILS} WHERE u.disabled = 0 AND (${where})`, ...values)
  const [late, silent, soon] = await Promise.all([
    find("r.status = 'accepted' AND r.late_reminders < 3 AND r.due_at < ? AND (r.reminded_at IS NULL OR r.reminded_at < ?)", inDays(-3), inDays(-5.5)),
    find("r.status = 'invited' AND r.asked_again = 0 AND r.invited_at < ? AND r.due_at > ?", inDays(-7), now()),
    find("r.status IN ('invited', 'accepted') AND (r.reminded_at IS NULL OR r.reminded_at < ?) AND r.due_at >= ? AND r.due_at < ?", inDays(-4), now(), inDays(3)),
  ])
  // Nobody gets two about one review on one day
  const asked = new Set(silent.map((r) => r.id))
  const groups = [[late, 'review_late', ', late_reminders = late_reminders + 1'], [silent, 'review_unanswered', ', asked_again = 1'], [soon.filter((r) => !asked.has(r.id)), 'review_due', '']] as const
  // The note that someone was reminded is saved together with the message, so neither is ever without the other
  return (await Promise.all(groups.map(async ([list, key, change]) => (list.length ? [
    db.prepare(`UPDATE reviews SET reminded_at = ?${change} WHERE id IN (SELECT value FROM json_each(?))`).bind(now(), JSON.stringify(list.map((r) => r.id))),
    ...await Promise.all(list.map((r) => reminder(db, site, r, key))),
  ] : [])))).flat()
}
