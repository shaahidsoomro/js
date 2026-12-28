import type { Env, Settings } from './types'
import { all, inDays, now, one } from './lib/db'
import { checkBackup, clearCopies } from './lib/backup'
import { checkDois } from './lib/doi'
import { remindDocuments } from './lib/documents'
import { sendDigests } from './lib/digest'
import { dropOldDrafts } from './lib/drafts'
import { remindReviewers } from './lib/reminders'
import { dropUnused } from './lib/store'
import { purge } from './lib/trash'

/**
 * Remind reviewers, send summaries and clear expired records. Returns whether all of it worked.
 * Each part is saved whole or not at all, and one that fails does not stop the others, so the work can be repeated.
 */
export async function daily(env: Env): Promise<boolean> {
  const db = env.DB
  let good = true
  const part = async (work: () => Promise<unknown>) => { try { await work() } catch (e) { good = false; console.error(e) } }
  const save = async (statements: D1PreparedStatement[]) => { if (statements.length) await db.batch(statements) }
  await part(async () => {
    const site = (await one<{ value: string }>(db, "SELECT value FROM settings WHERE key = 'site_url'"))?.value ?? ''
    for (const letters of [remindReviewers, remindDocuments, sendDigests]) await part(async () => save(await letters(db, site)))
  })
  await part(() => save([
    dropOldDrafts(db),
    db.prepare('DELETE FROM undo WHERE created_at < ?').bind(inDays(-1)),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM tokens WHERE expires_at < ?').bind(now()),
    db.prepare('DELETE FROM login_tries WHERE tried_at < ?').bind(inDays(-1)),
    db.prepare('DELETE FROM outbox WHERE sent_at < ?').bind(inDays(-30)),
    db.prepare('DELETE FROM subscribers WHERE confirmed_at IS NULL AND asked_at < ?').bind(inDays(-7)),
  ]))
  // Accounts that programs or typing mistakes left behind: made by the person themselves and never confirmed
  await part(() => db.prepare(`DELETE FROM users WHERE verified_at IS NULL AND created_at < ? AND (password_hash IS NOT NULL OR google_sub IS NOT NULL) AND is_admin = 0 AND is_editor = 0 AND is_copyeditor = 0 AND is_publisher = 0
    AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.reviewer_id = users.id) AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.submitter_id = users.id)`).bind(inDays(-14)).run())
  await part(() => purge(env))
  await part(() => dropUnused(env))
  await part(() => clearCopies(env))
  await part(() => checkBackup(env))
  // Each DOI about once a month. Another service's trouble is no reason to repeat the day's work
  const s = Object.fromEntries((await all<{ key: string; value: string }>(db, "SELECT key, value FROM settings WHERE key IN ('site_url', 'crossref_test')").catch(() => [])).map((x) => [x.key, x.value])) as Settings
  if (s.crossref_test !== '1') await checkDois(db, s, 10, inDays(-30)).catch((e) => console.error(e))
  return good
}
