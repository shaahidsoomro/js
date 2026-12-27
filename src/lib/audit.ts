// The activity log. What happens to a submission is in `events`; this adds the rest of the office's work.
import type { C } from '../types'
import { now } from './db'
import { nameOf } from './mail'

/** What each address does. The first pattern that fits wins; an empty text means that nothing changed. */
const ACTIONS: [RegExp, string][] = [
  // These are in the history of their submission, or change nothing
  [/^\/editor\/submissions\/(\d+)\/delete$/, 'Submission $1 moved to the trash'], [/^\/editor\/(submissions|stages)\//, ''], [/^\/guest\//, ''], [/\/(preview|example|test|lookup)$/, ''], [/^\/editor\/(preview|mode|practice\/open)/, ''],
  [/^\/editor\/users$/, 'Person added'], [/^\/editor\/users\/(\d+)\/two-step$/, 'Two-step sign-in turned off for person $1'], [/^\/editor\/users\/(\d+)\/link$/, 'Password link made for person $1'], [/^\/editor\/users\/(\d+)$/, 'Roles of person $1 changed'],
  [/^\/editor\/settings$/, 'Settings changed'], [/^\/editor\/front$/, 'Announcement bar or visit counter saved'], [/^\/editor\/settings\/sections\/(\w+)$/, 'Section $1 changed'], [/^\/editor\/settings\/mail\/disconnect$/, 'Google mailbox disconnected'], [/^\/editor\/settings\/backup\/run$/, 'Backup started'], [/^\/editor\/settings\/backup\/stop$/, 'Backup turned off'],
  [/^\/editor\/plugins\/([\w-]+)$/, 'Plugin $1 changed'], [/^\/editor\/emails\/(\w+)\/restore$/, 'Original wording of email $1 restored'], [/^\/editor\/emails\/(\w+)$/, 'Wording of email $1 changed'],
  [/^\/editor\/letters\/(\w+)\/delete$/, 'Letter $1 deleted'], [/^\/editor\/letters\/(\w+)$/, 'Letter $1 saved'], [/^\/editor\/pages\/([\w-]+)$/, 'Page $1 changed'], [/^\/editor\/announcements\/(\w+)\/delete$/, 'Announcement $1 deleted'], [/^\/editor\/announcements\/(\w+)$/, 'Announcement $1 saved'], [/^\/editor\/board$/, 'Editorial board changed'],
  [/^\/editor\/issues$/, 'Issue created'], [/^\/editor\/issues\/(\d+)\/delete$/, 'Issue $1 deleted'], [/^\/editor\/issues\/(\d+)\/publish$/, 'Issue $1 published'], [/^\/editor\/issues\/(\d+)\/plan$/, 'Issue $1 planned for a date'], [/^\/editor\/issues\/(\d+)\/unplan$/, 'Planned date of issue $1 removed'],
  [/^\/editor\/issues\/(\d+)\/cover/, 'Cover of issue $1 changed'], [/^\/editor\/issues\/(\d+)\/call$/, 'Call for papers of issue $1 changed'], [/^\/editor\/issues\/(\d+)\/guests/, 'Guest editors of issue $1 changed'], [/^\/editor\/issues\/(\d+)/, 'Issue $1 changed'],
  [/^\/editor\/undo\//, 'A change was undone'], [/^\/editor\/trash\/(\d+)\/restore$/, 'Restored from the trash (entry $1)'], [/^\/editor\/trash\/(\d+)\/delete$/, 'Deleted for good (trash entry $1)'],
  [/^\/editor\/certificates$/, 'Signers or pictures of certificates changed'], [/^\/editor\/logos$/, 'Logos changed'], [/^\/editor\/review-form/, 'Review form changed'], [/^\/editor\/doi\/(\d+)$/, 'DOI of submission $1 sent to Crossref'],
  [/^\/editor\/indexing\/dois/, 'DOIs assigned, sent or checked'], [/^\/editor\/indexing\/packs\/([\w-]+)$/, 'Answers of application pack $1 changed'], [/^\/editor\/indexing\/issn$/, 'ISSN looked up'], [/^\/editor\/health/, 'Setup step marked'],
  [/^\/editor\/integrity\/(\d+)\/publish$/, 'Integrity report $1 published'], [/^\/editor\/integrity\/(\d+)\/hide$/, 'Integrity report $1 taken off the website'],
  [/^\/publisher\/office\/details$/, 'Publisher details changed'], [/^\/publisher\/office\/documents$/, 'Publisher document added'], [/^\/publisher\/office\/documents\/(\d+)\/renew$/, 'Publisher document $1 renewed'], [/^\/publisher\/office\/documents\/(\d+)\/delete$/, 'Publisher document $1 deleted'], [/^\/publisher\/office\/documents\/(\d+)$/, 'Publisher document $1 changed'],
  [/^\/editor\/payments\//, ''],
]
/** An action that is not described above is still recorded, by its address. */
export function describe(path: string) {
  if (!/^\/(editor|publisher|guest)(\/|$)/.test(path)) return ''
  const found = ACTIONS.find(([p]) => p.test(path))
  return found ? found[1].replace('$1', found[0].exec(path)![1] ?? '') : `Action: ${path}`
}
/** Record what this request did. A handler can say it better with c.set('audit', …). */
export async function record(c: C) {
  const user = c.get('user')
  const action = c.get('audit') ?? (c.req.method === 'POST' ? describe(c.req.path) : '')
  if (!user || !action || c.res.status >= 400) return
  try { await c.env.DB.prepare('INSERT INTO audit (user_id, name, action, created_at) VALUES (?, ?, ?, ?)').bind(user.id, nameOf(user), action.slice(0, 500), now()).run() } catch (e) { console.error(e) }
}
