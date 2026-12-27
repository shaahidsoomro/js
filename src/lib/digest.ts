import { all, inDays, now } from './db'
import { mail } from './mail'

interface News { id: number; subject: string; body: string; user: number; email: string; given_name: string; family_name: string; staff: number }
/** Gather waiting news into one email per person, once a day or once a week. */
export async function sendDigests(db: D1Database, site: string) {
  // Half a day's grace, because the daily work starts with the first visit of a day
  const news = await all<News>(db, `SELECT o.id, o.subject, o.body, u.id AS user, u.email, u.given_name, u.family_name, (u.is_editor = 1 OR u.is_admin = 1) AS staff
    FROM outbox o JOIN users u ON u.email = o.recipient WHERE o.digest <> '' AND o.sent_at IS NULL AND o.next_at <= ? AND u.disabled = 0 AND (u.digest <> 'weekly' OR u.digest_at < ?) ORDER BY o.id LIMIT 500`, now(), inDays(-6.5))
  const people = new Map<number, News[]>()
  for (const n of news) people.set(n.user, [...(people.get(n.user) ?? []), n])
  return [...people.values()].flatMap((list) => {
    const p = list[0]!
    // One line for each, even when the same thing happened twice
    const items = [...new Set(list.map((n) => [n.subject, (JSON.parse(n.body) as { link?: string }).link].filter(Boolean).join('\n')))].join('\n\n')
    return [mail(db, p, 'digest', { items }, `${site}${p.staff ? '/editor' : '/dashboard'}`),
      db.prepare("UPDATE outbox SET sent_at = ?, body = '' WHERE id IN (SELECT value FROM json_each(?))").bind(now(), JSON.stringify(list.map((n) => n.id))), db.prepare('UPDATE users SET digest_at = ? WHERE id = ?').bind(now(), p.user)]
  })
}
/** Someone who wants each message at once again also gets those that were being held for the next summary. */
export const releaseNews = (db: D1Database, email: string) => db.prepare("UPDATE outbox SET digest = '' WHERE recipient = ? AND sent_at IS NULL").bind(email)
