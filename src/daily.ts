import type { Env } from './types'
import { all, inDays, now, one } from './lib/db'
import { mail } from './lib/mail'
import { day } from './lib/text'

/** Remind reviewers once, three days before the due date, and clear expired records. */
export async function daily(env: Env) {
  const db = env.DB
  const site = (await one<{ value: string }>(db, "SELECT value FROM settings WHERE key = 'site_url'"))?.value ?? ''
  const due = await all<{ id: number; due_at: string; title: string; email: string; given_name: string; family_name: string }>(db, `UPDATE reviews SET reminded_at = ? WHERE status IN ('invited', 'accepted') AND reminded_at IS NULL AND due_at < ?
    RETURNING id, due_at, (SELECT title FROM submissions WHERE id = submission_id) AS title, (SELECT email FROM users WHERE id = reviewer_id) AS email, (SELECT given_name FROM users WHERE id = reviewer_id) AS given_name, (SELECT family_name FROM users WHERE id = reviewer_id) AS family_name`, now(), inDays(3))
  await db.batch([
    ...due.map((r) => mail(db, r.email, `Review due: ${r.title}`, `Dear ${r.given_name} ${r.family_name},\n\nYour review of "${r.title}" is due on ${day(r.due_at)}.\n\n${site ? `${site}/reviews/${r.id}` : 'Please sign in to the journal website to complete it.'}`)),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM tokens WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM outbox WHERE sent_at < ?').bind(inDays(-30)),
  ])
}
