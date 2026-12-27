import type { Env } from './types'
import { all, inDays, now, one } from './lib/db'
import { checkBackup } from './lib/backup'
import { mail } from './lib/mail'
import { mailDate } from './lib/text'

/** Remind reviewers once, three days before the due date, and clear expired records. */
export async function daily(env: Env) {
  const db = env.DB
  const site = (await one<{ value: string }>(db, "SELECT value FROM settings WHERE key = 'site_url'"))?.value ?? ''
  const due = await all<{ id: number; due_at: string; title: string; email: string; given_name: string; family_name: string }>(db, `UPDATE reviews SET reminded_at = ? WHERE status IN ('invited', 'accepted') AND reminded_at IS NULL AND due_at < ?
    RETURNING id, due_at, (SELECT title FROM submissions WHERE id = submission_id) AS title, (SELECT email FROM users WHERE id = reviewer_id) AS email, (SELECT given_name FROM users WHERE id = reviewer_id) AS given_name, (SELECT family_name FROM users WHERE id = reviewer_id) AS family_name`, now(), inDays(3))
  await db.batch([
    ...due.map((r) => mail(db, r, 'review_due', { title: r.title, due: mailDate(r.due_at) }, site && `${site}/reviews/${r.id}`)),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM tokens WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM outbox WHERE sent_at < ?').bind(inDays(-30)),
  ])
  await checkBackup(env)
}
