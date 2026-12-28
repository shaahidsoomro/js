import { type Env, UserError } from '../types'
import { all, now, one, run } from './db'

/** Permission to send, and to learn which mailbox agreed. It cannot read any mail. */
const SCOPE = 'openid email https://www.googleapis.com/auth/gmail.send'
/** Permission for files this site creates in Drive. It cannot see any other file. */
const DRIVE = 'https://www.googleapis.com/auth/drive.file'
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

export interface Mailbox { address: string; token: string; connected_at: string; last_error: string; backup: number; backup_folder: string; backup_error: string; data_at: string; data_error: string }
export const mailbox = (env: Env) => one<Mailbox>(env.DB, 'SELECT * FROM mailbox WHERE id = 1')
/** Google refused the mailbox itself or its limit is reached, so no message can go out now. */
export class MailboxError extends Error {}

const key = async (env: Env) =>
  crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mailbox:${env.GOOGLE_CLIENT_SECRET}`)), 'AES-GCM', false, ['encrypt', 'decrypt'])
async function seal(env: Env, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  return `${base64(iv)}.${base64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(value))))}`
}
async function open(env: Env, value: string) {
  const [iv = '', data = ''] = value.split('.')
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64') }, await key(env), Buffer.from(data, 'base64')))
  } catch {
    throw new MailboxError('The Google client secret has changed. Connect the mailbox again.')
  }
}

export const consentUrl = (env: Env, back: string, state: string, backup: boolean) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: back, response_type: 'code', scope: backup ? `${SCOPE} ${DRIVE}` : SCOPE, access_type: 'offline', prompt: 'consent',
  state, login_hint: env.MAIL_FROM, hd: env.MAIL_FROM.split('@')[1] ?? '',
})}`

const tokens = (env: Env, body: Record<string, string>) => fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...body }),
})

/** Finish connecting: exchange Google's code for a lasting permission and store it. */
export async function connect(env: Env, code: string, back: string, wantsBackup: boolean) {
  const response = await tokens(env, { grant_type: 'authorization_code', code, redirect_uri: back })
  const answer = await response.json<{ refresh_token?: string; id_token?: string; scope?: string; error?: string }>().catch(() => ({ error: `error ${response.status}` }) as never)
  if (!response.ok) throw new UserError(`Google refused the connection (${answer.error ?? response.status}). Please check the client ID and secret, and try again.`)
  // The answer came straight from Google over HTTPS, so its signature needs no further check
  const { email = '' } = JSON.parse(Buffer.from(answer.id_token?.split('.')[1] ?? 'e30', 'base64url').toString()) as { email?: string }
  const domain = env.MAIL_FROM.split('@')[1]
  if (!answer.refresh_token || !answer.scope?.split(' ').includes('https://www.googleapis.com/auth/gmail.send')) throw new UserError('Google did not give permission to send email. Please try again and tick that permission.')
  if (email.split('@')[1]?.toLowerCase() !== domain) throw new UserError(`Please sign in with a mailbox that ends in @${domain}.`)
  const backup = answer.scope.split(' ').includes(DRIVE)
  if (wantsBackup && !backup) throw new UserError('Google did not give permission to store files. Please try again and tick the Google Drive permission.')
  const address = email.toLowerCase()
  // Remembered apart from the mailbox, so that the copies are found again after a disconnection or a restored database
  const kept = Object.fromEntries((await all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings WHERE key IN ('backup_account', 'backup_folder')")).map((r) => [r.key, r.value]))
  const same = kept.backup_account === address
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO mailbox (id, address, token, connected_at, backup, backup_folder) VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET address = excluded.address, token = excluded.token, connected_at = excluded.connected_at, backup = excluded.backup, backup_folder = excluded.backup_folder, last_error = '', backup_error = '', data_error = ''`).bind(address, await seal(env, answer.refresh_token), now(), backup ? 1 : 0, same ? kept.backup_folder ?? '' : ''),
    env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'backup_account'").bind(address),
    // The site cannot reach copies in another account's Drive, so they are made again
    ...(same ? [] : [env.DB.prepare("UPDATE settings SET value = '' WHERE key = 'backup_folder'"), env.DB.prepare("UPDATE files SET backup_id = '', backup_at = ''"), env.DB.prepare("UPDATE documents SET backup_id = '', backup_at = ''")]),
    ...(backup ? [env.DB.prepare("UPDATE pages SET body = replace(body, 'Google Workspace delivers its email.', 'Google Workspace delivers its email and stores backup copies of uploaded files and of the journal’s records.'), body_ur = replace(body_ur, 'اس کی ای میل Google Workspace پہنچاتا ہے۔', 'اس کی ای میل Google Workspace پہنچاتا ہے، جو اپ لوڈ کی گئی فائلوں اور جریدے کے ریکارڈ کی حفاظتی نقول بھی محفوظ رکھتا ہے۔') WHERE slug = 'privacy'")] : []),
  ])
}

/** Forget the mailbox, and tell Google to cancel the permission. */
export async function disconnect(env: Env) {
  const box = await mailbox(env)
  if (!box) return
  await run(env.DB, 'DELETE FROM mailbox WHERE id = 1')
  try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: await open(env, box.token) }) }) } catch (e) { console.error(e) }
}

export async function accessToken(env: Env, box: Mailbox) {
  const response = await tokens(env, { grant_type: 'refresh_token', refresh_token: await open(env, box.token) })
  const answer = await response.json<{ access_token?: string; error?: string }>().catch(() => ({}) as { access_token?: string; error?: string })
  if (answer.error === 'invalid_grant') throw new MailboxError('Google no longer accepts this connection. Connect the mailbox again.')
  if (!answer.access_token) throw new MailboxError(`Google sign-in failed (${answer.error ?? response.status}).`)
  return answer.access_token
}

/** Header text, with anything beyond plain ASCII encoded in pieces that mail programs accept. */
export function header(value: string) {
  const line = value.replace(/[\r\n]+/g, ' ')
  if (/^[\x20-\x7e]*$/.test(line)) return line
  const parts = ['']
  for (const char of line) {
    if (Buffer.byteLength(parts.at(-1)! + char) > 42) parts.push('')
    parts[parts.length - 1] += char
  }
  return parts.map((p) => `=?UTF-8?B?${Buffer.from(p).toString('base64')}?=`).join('\r\n ')
}

export interface Message { from: string; name: string; to: string; replyTo?: string; subject: string; text: string; html: string; logo: { mime: string; data: string }; /** Where mail programs take the person off a list, with one click. */ stop?: string }
/** The text both ways, so that every mail program can show it. The logo travels inside, so nothing is loaded from a server. */
function content(m: Message) {
  const wrap = (data: string) => data.replace(/.{76}/g, '$&\r\n')
  const part = (type: string, text: string) => [`Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap(Buffer.from(text).toString('base64'))]
  const file = m.logo.mime === 'image/jpeg' ? 'logo.jpg' : 'logo.png'
  // These marks cannot occur in base64
  const [either, together] = ['=_either', '=_together']
  return [
    `Content-Type: multipart/alternative; boundary="${either}"`, '', `--${either}`, ...part('text/plain', m.text),
    `--${either}`, `Content-Type: multipart/related; type="text/html"; boundary="${together}"`, '', `--${together}`, ...part('text/html', m.html),
    `--${together}`, `Content-Type: ${m.logo.mime}; name="${file}"`, 'Content-Transfer-Encoding: base64', 'Content-ID: <logo>', `Content-Disposition: inline; filename="${file}"`, '', wrap(m.logo.data),
    `--${together}--`, `--${either}--`, '',
  ]
}
export async function send(token: string, m: Message) {
  const plain = (address: string) => address.replace(/[\r\n<>]/g, '')
  const name = /^[\x20-\x7e]*$/.test(m.name) ? `"${m.name.replace(/["\\]/g, '')}"` : header(m.name)
  const raw = [
    `From: ${name} <${plain(m.from)}>`, `To: <${plain(m.to)}>`, ...(m.replyTo ? [`Reply-To: <${plain(m.replyTo)}>`] : []), `Subject: ${header(m.subject)}`,
    ...(m.stop && /^https:\/\/[\x21-\x7e]+$/.test(m.stop) ? [`List-Unsubscribe: <${m.stop}>`, 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
    'MIME-Version: 1.0', ...content(m),
  ].join('\r\n')
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
  })
  if (response.ok) return
  const reason = ((await response.json<{ error?: { message?: string } }>().catch(() => ({}))) as { error?: { message?: string } }).error?.message?.slice(0, 250) ?? ''
  // These concern the mailbox or its limits, not this message
  if ([401, 403, 429].includes(response.status)) throw new MailboxError(`Google: ${reason || response.status}`)
  throw new Error(`${response.status} ${reason}`)
}
