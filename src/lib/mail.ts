import type { Env } from '../types'
import { all, now, run } from './db'
import { accessToken, mailbox, MailboxError, send } from './gmail'

const MAX_ATTEMPTS = 6

/** A statement that queues one message. Batch it with the change it announces. */
export const mail = (db: D1Database, to: string, subject: string, body: string) =>
  db.prepare('INSERT INTO outbox (recipient, subject, body, created_at, next_at) VALUES (?, ?, ?, ?, ?)')
    .bind(to, subject.replace(/\s+/g, ' ').slice(0, 200), body, now(), now())

/** Send what is due from the connected Google mailbox. Failures are retried with growing delays. */
export async function deliver(env: Env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return
  const box = await mailbox(env)
  if (!box) return
  const names = await all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings WHERE key IN ('name', 'contact_email')")
  const setting = Object.fromEntries(names.map((n) => [n.key, n.value]))
  // Claiming a message moves its next attempt forward, so two runs cannot both send it
  const due = await all<{ id: number; recipient: string; subject: string; body: string }>(env.DB, `
    UPDATE outbox SET attempts = attempts + 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (5 * (1 << attempts)) || ' minutes')
    WHERE id IN (SELECT id FROM outbox WHERE sent_at IS NULL AND attempts < ? AND next_at <= ? ORDER BY id LIMIT 25)
    RETURNING id, recipient, subject, body`, MAX_ATTEMPTS, now())
  if (!due.length) return
  let token = ''
  for (const [i, m] of due.entries()) {
    try {
      token ||= await accessToken(env, box)
      await send(token, { from: env.MAIL_FROM, name: setting.name ?? 'Journal', to: m.recipient, replyTo: setting.contact_email, subject: m.subject, text: m.body })
    } catch (e) {
      if (!(e instanceof MailboxError)) { await run(env.DB, 'UPDATE outbox SET last_error = ? WHERE id = ?', String(e).slice(0, 300), m.id); continue }
      // Not the messages' fault, so it does not use up their attempts
      await env.DB.batch([
        env.DB.prepare("UPDATE outbox SET attempts = attempts - 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+15 minutes') WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(due.slice(i).map((x) => x.id))),
        env.DB.prepare('UPDATE mailbox SET last_error = ? WHERE id = 1').bind(e.message),
      ])
      return
    }
    // The body can hold a sign-in link, so it is not kept after sending
    await run(env.DB, "UPDATE outbox SET sent_at = ?, body = '', last_error = '' WHERE id = ?", now(), m.id)
  }
  if (box.last_error) await run(env.DB, "UPDATE mailbox SET last_error = '' WHERE id = 1")
}
