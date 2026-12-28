import { type C, type Issue, type Submission, type User, UserError } from '../types'
import { origin } from './access'
import { all, commit, issueName, logEvent, move, now, one, reindex, run } from './db'
import { mail } from './mail'
import { moment } from './text'
import { active } from '../plugins'

/** Refuses when a plugin, such as the publication fee, still holds an article back. */
export const clearToPublish = async (c: C, items: Submission[]) => {
  for (const p of active(c.get('settings'))) for (const [n, reason] of await p.blocks?.(c.env.DB, items) ?? []) {
    const s = items.find((x) => x.id === n)
    if (s) throw new UserError(`${s.title}: ${reason}`, 409)
  }
}

/** Put an issue and its articles online, all together or not at all. */
export async function publishIssue(c: C, i: Issue, by: number | null, planned = false) {
  const db = c.env.DB
  if (i.published_at) throw new UserError('This issue is already published.', 409)
  const items = await all<Submission & Pick<User, 'email' | 'given_name' | 'family_name'>>(db, "SELECT s.*, u.email, u.given_name, u.family_name FROM submissions s JOIN users u ON u.id = s.submitter_id WHERE s.issue_id = ? AND s.status = 'scheduled'", i.id)
  if (!items.length) throw new UserError('This issue has no scheduled articles.')
  await clearToPublish(c, items)
  // When two people publish at once, the second one finds no scheduled article, and nothing of theirs is kept
  await commit(db, [...items.flatMap((s) => [move(db, s.id, ['scheduled'], 'published'), db.prepare('UPDATE submissions SET published_at = ? WHERE id = ?').bind(now(), s.id), logEvent(db, s.id, by, planned ? 'Published, as planned' : 'Published'),
    mail(db, s, 'published', { title: s.title, issue: issueName(i) }, `${origin(c)}/article/${s.id}`)]),
  db.prepare("UPDATE issues SET published_at = ?, step = 0, publish_at = NULL, publish_error = '', alert_next = 0 WHERE id = ?").bind(now(), i.id),
  ...active(c.get('settings')).flatMap((p) => p.published?.(c, items.map((s) => ({ id: s.id, volume: i.volume, number: i.number, year: i.year }))) ?? []), ...await reindex(db, items.map((s) => s.id))])
}

/** Publish an issue whose date has come. What stands in the way is told to the editor who planned it, and shown in the office. */
export async function publishDue(c: C) {
  const db = c.env.DB
  // One on each visit, because a visit may do only so much
  const i = await one<Issue>(db, 'SELECT * FROM issues WHERE publish_at <= ? AND published_at IS NULL ORDER BY publish_at LIMIT 1', now())
  if (!i) return
  const editor = i.publish_by ? await one<User>(db, 'SELECT * FROM users WHERE id = ? AND disabled = 0', i.publish_by) : null
  const tell = async (result: string, link: string) => { if (editor) await mail(db, editor, 'planned', { issue: issueName(i), due: moment(i.publish_at!), result }, `${origin(c)}${link}`).run() }
  try {
    await publishIssue(c, i, editor?.id ?? null, true)
  } catch (e) {
    // The site's own trouble passes, so the next visit tries again
    if (!(e instanceof UserError)) throw e
    if (await run(db, 'UPDATE issues SET publish_at = NULL, publish_error = ?, step = 4 WHERE id = ? AND published_at IS NULL AND publish_at IS NOT NULL', e.message.slice(0, 500), i.id)) await tell(`It could not be published. ${e.message}\n\nPlease put this right, and publish the issue or choose a new date.`, `/editor/issues/${i.id}/publish?step=3`)
    return
  }
  await tell('It is published, and its authors get an email.', `/issues/${i.id}`)
}
