// Email to readers who asked for new issues
import type { Env, Issue } from '../types'
import { all, articles, inDays, issueName, now, one } from './db'
import { MESSAGES, subjectOf } from './messages'
import { names } from './text'

/** Google limits what a mailbox sends in a day. This leaves enough for the journal's own letters. */
export const DAILY_ALERTS = 400
/** As many as one visit delivers. */
const PORTION = 25
const MOST_TITLES = 40

export const stopLink = (site: string, token = '') => `${site}/alerts/stop?token=${token}`

/** Queue the next few emails about a new issue. Readers who join later wait for the next one. */
export async function sendAlerts(env: Env, site: string) {
  const db = env.DB
  const i = await one<Issue & { waiting: number; today: number }>(db, `SELECT *, (SELECT COUNT(*) FROM outbox WHERE template = 'alert' AND sent_at IS NULL AND attempts < 6 AND created_at > ?1) AS waiting, (SELECT COUNT(*) FROM outbox WHERE template = 'alert' AND created_at > ?1) AS today
    FROM issues WHERE alert_next IS NOT NULL AND published_at IS NOT NULL ORDER BY published_at LIMIT 1`, inDays(-1))
  if (!i || i.waiting || i.today >= DAILY_ALERTS) return
  const from = i.alert_next!
  const next = await all<{ id: number }>(db, 'SELECT id FROM subscribers WHERE id > ? AND confirmed_at <= ? ORDER BY id LIMIT ?', from, i.published_at!, Math.min(PORTION, DAILY_ALERTS - i.today))
  const last = next.at(-1)?.id ?? null
  const statements = [db.prepare('UPDATE issues SET alert_next = ? WHERE id = ? AND alert_next = ?').bind(last, i.id, from)]
  if (last) {
    const items = await articles(db, 's.issue_id = ?', [i.id])
    const list = items.slice(0, MOST_TITLES).map((a) => [a.title, names(a.authors), `${site}/article/${a.id}`].filter(Boolean).join('\n'))
    if (items.length > MOST_TITLES) list.push(`And ${items.length - MOST_TITLES} more.`)
    const values = { issue: `${issueName(i)}${i.title && `: ${i.title}`}`, articles: list.join('\n\n'), link: `${site}/issues/${i.id}` }
    // Written first and only if nobody else has done this portion, in one transaction with the mark that it is done
    statements.unshift(db.prepare(`INSERT INTO outbox (recipient, template, subject, body, created_at, next_at) SELECT email, 'alert', ?1, json_set(?2, '$.stop_link', ?3 || token), ?4, ?4 FROM subscribers
      WHERE id > ?5 AND id <= ?6 AND confirmed_at <= ?7 AND (SELECT alert_next FROM issues WHERE id = ?8) = ?5`).bind(subjectOf(MESSAGES.alert.subject, values), JSON.stringify(values), stopLink(site), now(), from, last, i.published_at!, i.id))
  }
  await db.batch(statements)
}
