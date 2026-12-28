import type { Env, User } from '../types'
import { all, now, run } from './db'
import { accessToken, mailbox, MailboxError, send } from './gmail'
import { emailLogo } from './logos'
import { holdUntil } from './undo'
import { compose, isMessage, type MessageKey, MESSAGES, subjectOf, type Wording } from './messages'

export const MAX_ATTEMPTS = 6

type Person = { given_name: string; family_name: string }
export const nameOf = (p: Person) => `${p.given_name} ${p.family_name}`.trim()
/** Who signs a letter. */
export const signed = (u: User) => ({ sender: nameOf(u), role: u.is_editor || u.is_admin ? 'Handling Editor' : 'Guest Editor' })
/**
 * A statement that queues one message, with the details its wording mentions and the page its button opens.
 * Batch it with the change it announces. `undo` is the key of a change that can be taken back: the message waits until then.
 * News for editors joins their daily or weekly email if they chose one.
 */
export const mail = (db: D1Database, to: { email: string } & Person, key: MessageKey, details: Record<string, string>, link = '', undo = '') => {
  const values = { name: nameOf(to), ...details, link }
  const news = MESSAGES[key].group === 'Editors and copyeditors' && !['digest', 'planned', 'guest', 'document_due'].includes(key)
  return db.prepare(`INSERT INTO outbox (recipient, template, subject, body, created_at, next_at, undo, digest) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, CASE WHEN ?8 THEN COALESCE((SELECT digest FROM users WHERE email = ?1), '') ELSE '' END)`)
    .bind(to.email, key, subjectOf(MESSAGES[key].subject, values), JSON.stringify(values), now(), undo ? holdUntil() : now(), undo, news ? 1 : 0)
}
/** The wording in use: an administrator's if there is one, otherwise the original. */
export const wordings = async (db: D1Database) => {
  const own = new Map((await all<Wording & { key: string }>(db, 'SELECT key, subject, body, button FROM messages')).map((m) => [m.key, m]))
  return (key: MessageKey): Wording => own.get(key) ?? MESSAGES[key]
}

/** Send what is due from the connected Google mailbox. Failures are retried with growing delays. */
export async function deliver(env: Env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return
  const box = await mailbox(env)
  if (!box) return
  // A heavy logo takes more work for each message, so fewer leave in one round.
  // Claiming a message moves its next attempt forward, so two runs cannot both send it
  const due = await all<{ id: number; recipient: string; template: string; subject: string; body: string }>(env.DB, `
    UPDATE outbox SET attempts = attempts + 1, next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || (5 * (1 << attempts)) || ' minutes')
    WHERE id IN (SELECT id FROM outbox WHERE sent_at IS NULL AND digest = '' AND attempts < ? AND next_at <= ? ORDER BY template = 'alert', id LIMIT COALESCE((SELECT CASE WHEN LENGTH(data) > 40000 THEN 8 END FROM logos WHERE key = 'email'), 25))
    RETURNING id, recipient, template, subject, body`, MAX_ATTEMPTS, now())
  if (!due.length) return
  const [settings, wording] = await Promise.all([
    all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings WHERE key IN ('name', 'acronym', 'publisher', 'address', 'phone', 'contact_email', 'site_url', 'publisher_registration', 'logo_email')"), wordings(env.DB),
  ])
  const sender = Object.fromEntries(settings.map((n) => [n.key, n.value]))
  const logo = await emailLogo(env.DB, sender)
  let token = ''
  // The database may return them in another order than it chose them
  for (const [i, m] of due.sort((a, b) => Number(a.template === 'alert') - Number(b.template === 'alert') || a.id - b.id).entries()) {
    try {
      token ||= await accessToken(env, box)
      // A message without a template holds its finished text
      const values: Record<string, string> = isMessage(m.template) ? JSON.parse(m.body) : {}
      const content = isMessage(m.template) ? compose(wording(m.template), values, sender) : compose({ subject: '', body: m.body, button: '' }, {}, sender)
      await send(token, { from: env.MAIL_FROM, name: sender.name ?? 'Journal', to: m.recipient, replyTo: sender.contact_email, ...content, logo, subject: content.subject || m.subject, stop: values.stop_link })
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
