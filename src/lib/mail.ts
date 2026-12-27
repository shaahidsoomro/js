import type { Env } from '../types'
import { all, now, run } from './db'

const MAX_ATTEMPTS = 6

/** A statement that queues one message. Batch it with the change it announces. */
export const mail = (db: D1Database, to: string, subject: string, body: string) =>
  db.prepare('INSERT INTO outbox (recipient, subject, body, created_at, next_at) VALUES (?, ?, ?, ?, ?)')
    .bind(to, subject.replace(/\s+/g, ' ').slice(0, 200), body, now(), now())

/** Send what is due through Resend. Failures are retried with growing delays. */
export async function deliver(env: Env) {
  if (!env.MAIL_FROM || !env.RESEND_API_KEY) return
  const names = await all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings WHERE key IN ('name', 'contact_email')")
  const setting = Object.fromEntries(names.map((n) => [n.key, n.value]))
  // Claiming a message moves its next attempt forward, so two runs cannot both send it
  const due = await all<{ id: number; recipient: string; subject: string; body: string; created_at: string }>(env.DB, `
    UPDATE outbox SET attempts = attempts + 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (5 * (1 << attempts)) || ' minutes')
    WHERE id IN (SELECT id FROM outbox WHERE sent_at IS NULL AND attempts < ? AND next_at <= ? ORDER BY id LIMIT 25)
    RETURNING id, recipient, subject, body, created_at`, MAX_ATTEMPTS, now())
  for (const [i, m] of due.entries()) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        // The key stops a repeated attempt from sending the same message twice
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': `journal-${m.id}-${m.created_at}` },
        body: JSON.stringify({
          from: `"${(setting.name ?? 'Journal').replace(/["\\\r\n]/g, '')}" <${env.MAIL_FROM}>`, to: [m.recipient], subject: m.subject, text: m.body,
          ...(setting.contact_email ? { reply_to: setting.contact_email } : {}),
        }),
      })
      if (response.status === 429) {
        // A sending limit was reached. That is not the messages' fault, so it does not use up their attempts
        await run(env.DB, "UPDATE outbox SET attempts = attempts - 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+15 minutes'), last_error = 'Sending limit reached' WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(due.slice(i).map((x) => x.id)))
        return
      }
      if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 200)}`)
      // The body can hold a sign-in link, so it is not kept after sending
      await run(env.DB, "UPDATE outbox SET sent_at = ?, body = '', last_error = '' WHERE id = ?", now(), m.id)
    } catch (e) {
      await run(env.DB, 'UPDATE outbox SET last_error = ? WHERE id = ?', String(e).slice(0, 300), m.id)
    }
  }
}
