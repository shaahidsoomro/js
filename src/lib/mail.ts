import type { Env } from '../types'
import { all, now, run } from './db'

const MAX_ATTEMPTS = 6

/** A statement that queues one message. Batch it with the change it announces. */
export const mail = (db: D1Database, to: string, subject: string, body: string) =>
  db.prepare('INSERT INTO outbox (recipient, subject, body, created_at, next_at) VALUES (?, ?, ?, ?, ?)')
    .bind(to, subject.replace(/\s+/g, ' ').slice(0, 200), body, now(), now())

/** Send what is due. Failures are retried with growing delays. */
export async function deliver(env: Env) {
  if (!env.MAIL_FROM || !env.EMAIL) return
  const names = await all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings WHERE key IN ('name', 'contact_email')")
  const setting = Object.fromEntries(names.map((n) => [n.key, n.value]))
  // Claiming a message moves its next attempt forward, so two runs cannot both send it
  const due = await all<{ id: number; recipient: string; subject: string; body: string; attempts: number }>(env.DB, `
    UPDATE outbox SET attempts = attempts + 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (5 * (1 << attempts)) || ' minutes')
    WHERE id IN (SELECT id FROM outbox WHERE sent_at IS NULL AND attempts < ? AND next_at <= ? ORDER BY id LIMIT 25)
    RETURNING id, recipient, subject, body, attempts`, MAX_ATTEMPTS, now())
  for (const m of due) {
    try {
      await env.EMAIL.send({
        from: { email: env.MAIL_FROM, name: setting.name ?? 'Journal' }, to: m.recipient, subject: m.subject, text: m.body,
        ...(setting.contact_email ? { replyTo: setting.contact_email } : {}),
      })
      // The body can hold a sign-in link, so it is not kept after sending
      await run(env.DB, "UPDATE outbox SET sent_at = ?, body = '', last_error = '' WHERE id = ?", now(), m.id)
    } catch (e) {
      await run(env.DB, 'UPDATE outbox SET last_error = ? WHERE id = ?', String(e).slice(0, 300), m.id)
    }
  }
}
