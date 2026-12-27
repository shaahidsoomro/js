import type { Env } from './types'
import { inDays, now, one } from './lib/db'
import { checkBackup } from './lib/backup'
import { dropOldDrafts } from './lib/drafts'
import { remindReviewers } from './lib/reminders'

/** Remind reviewers and clear expired records. */
export async function daily(env: Env) {
  const db = env.DB
  const site = (await one<{ value: string }>(db, "SELECT value FROM settings WHERE key = 'site_url'"))?.value ?? ''
  const reminders = await remindReviewers(db, site)
  await db.batch([
    ...reminders,
    dropOldDrafts(db),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM tokens WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM outbox WHERE sent_at < ?').bind(inDays(-30)),
  ])
  await checkBackup(env)
}
