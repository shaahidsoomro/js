import { origin } from './access'
import { mail } from './mail'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { type App, type C, type User, UserError } from '../types'
import { inDays, now, one, run } from './db'
import { stepOf } from './totp'

const SESSION_DAYS = 14
const COST = { N: 2 ** 14, r: 8, p: 5, maxmem: 32 * 1024 * 1024 }

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, COST, (e, key) => (e ? reject(e) : resolve(key))))

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `scrypt:${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`
}

export async function checkPassword(password: string, stored: string | null) {
  // Without an account, do the same work so timing does not reveal who has one
  const [, salt = '', key = ''] = (stored ?? `scrypt:${'A'.repeat(22)}==:${'A'.repeat(43)}=`).split(':')
  const derived = await derive(password, Buffer.from(salt, 'base64'))
  const same = timingSafeEqual(derived, Buffer.from(key, 'base64'))
  return stored !== null && same
}

export const newToken = () => randomBytes(32).toString('base64url')
export async function digest(token: string) {
  return Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex')
}

/** Constant-time comparison of two secrets of any length. */
export const sameSecret = async (a: string, b: string) => timingSafeEqual(Buffer.from(await digest(a)), Buffer.from(await digest(b)))

const cookieName = (c: C) => (new URL(c.req.url).protocol === 'https:' ? '__Host-session' : 'session')

/** Proof that a request returning from another site began in this session. */
export const sessionProof = async (c: C, purpose: string) => Buffer.from(await digest(`${purpose}:${getCookie(c, cookieName(c)) ?? ''}`)).toString('hex')

/** Start a session. A pending one opens nothing until the second step is done. */
export async function signIn(c: C, userId: number, pending = false) {
  const token = newToken()
  // The session this replaces must not stay open
  const before = getCookie(c, cookieName(c))
  if (before) await run(c.env.DB, 'DELETE FROM sessions WHERE token_hash = ?', await digest(before))
  await run(c.env.DB, 'INSERT INTO sessions (token_hash, user_id, expires_at, pending) VALUES (?, ?, ?, ?)', await digest(token), userId, inDays(pending ? 1 / 144 : SESSION_DAYS), pending ? 1 : 0)
  setCookie(c, cookieName(c), token, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86_400 })
}

export async function signOut(c: C) {
  const token = getCookie(c, cookieName(c))
  if (token) await run(c.env.DB, 'DELETE FROM sessions WHERE token_hash = ?', await digest(token))
  deleteCookie(c, cookieName(c), { path: '/', secure: new URL(c.req.url).protocol === 'https:' })
}

export async function currentUser(c: C): Promise<User | null> {
  const token = getCookie(c, cookieName(c))
  if (!token) return null
  return one<User>(c.env.DB, 'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND s.pending = 0 AND u.disabled = 0', await digest(token), now())
}

/** The person who gave the right password and still has to enter a code. Each try is counted, and five end it. */
export async function pendingUser(c: C, trying = false): Promise<User | null> {
  const token = getCookie(c, cookieName(c))
  if (!token) return null
  const hash = await digest(token)
  if (trying && !(await run(c.env.DB, 'UPDATE sessions SET tries = tries + 1 WHERE token_hash = ? AND pending = 1 AND tries < 5', hash))) return null
  return one<User>(c.env.DB, 'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND s.pending = 1 AND u.disabled = 0', hash, now())
}
export const endOtherSessions = async (c: C, userId: number) => run(c.env.DB, 'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, await digest(getCookie(c, cookieName(c)) ?? ''))

/** So many wrong codes in a row close the account to codes from the app: for 15 minutes at first, then twice as long each time, up to a day. */
const WRONG_CODES = 5
/** Check a code from the app or a recovery code, and use it up. Recovery codes are too long to guess, so they always work. */
export async function checkCode(c: C, user: User, code: string) {
  const db = c.env.DB
  if (!/^\d{6}$/.test(code)) return !!(await run(db, 'DELETE FROM recovery_codes WHERE code_hash = ? AND user_id = ?', await digest(code.toLowerCase().replace(/-/g, '')), user.id))
  // Counted before the code is looked at, so that many tries at one moment cannot slip through
  const tried = await one<{ code_fails: number }>(db, `UPDATE users SET code_fails = code_fails + 1, code_locked_until = CASE WHEN (code_fails + 1) % ${WRONG_CODES} = 0
    THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || MIN(1440, 15 * (1 << MIN(10, (code_fails + 1) / ${WRONG_CODES} - 1))) || ' minutes') ELSE code_locked_until END WHERE id = ? AND code_locked_until <= ? RETURNING code_fails`, user.id, now())
  if (!tried) throw new UserError('There were too many wrong codes, so codes from the app do not work for a while: 15 minutes at first, and longer if it happens again. A recovery code works now.', 429)
  const step = stepOf(user.totp_secret, code)
  if (step && await run(db, "UPDATE users SET totp_step = ?1, code_fails = 0, code_locked_until = '' WHERE id = ?2 AND totp_on = 1 AND totp_step < ?1", step, user.id)) return true
  // Whoever came this far knew the password, so its owner should hear of it
  if (tried.code_fails % WRONG_CODES === 0) await mail(db, user, 'wrong_codes', {}, `${origin(c)}/profile`).run()
  return false
}

/** So many wrong passwords in a row close an address for five minutes at first, then twice as long each time, up to an hour. */
const WRONG_PASSWORDS = 10
const triesKey = (address: string) => digest(`login:${address.trim().toLowerCase()}`)
/** Count a try to sign in, before the password is looked at. Addresses without an account are counted too, so the answer tells nobody who has one. */
export async function countTry(db: D1Database, address: string) {
  const open = await one(db, `INSERT INTO login_tries (key, fails, tried_at) VALUES (?1, 1, ?2) ON CONFLICT DO UPDATE SET tried_at = ?2, fails = CASE WHEN tried_at < ?3 THEN 1 ELSE fails + 1 END,
    closed_until = CASE WHEN tried_at >= ?3 AND (fails + 1) % ${WRONG_PASSWORDS} = 0 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+' || MIN(60, 5 * (1 << MIN(5, (fails + 1) / ${WRONG_PASSWORDS} - 1))) || ' minutes') ELSE '' END WHERE closed_until <= ?2 RETURNING fails`, await triesKey(address), now(), inDays(-1))
  if (!open) throw new UserError('There were too many wrong passwords for this address, so signing in with a password is closed for some minutes. “Forgot your password?” and signing in with Google still work.', 429)
}
export const forgetTries = async (db: D1Database, address: string) => db.prepare('DELETE FROM login_tries WHERE key = ?').bind(await triesKey(address))

/** Only paths on this site; "//host" and "/\\host" lead elsewhere. */
export const safeNext = (next: string) => (/^\/(?![/\\])[\w\-./]*$/.test(next) ? next : '/dashboard')

/** Create a single-use emailed token. Earlier ones of the same kind stop working. */
export async function issueToken(db: D1Database, userId: number, kind: 'verify' | 'password', days: number) {
  const token = newToken()
  await db.batch([
    db.prepare('DELETE FROM tokens WHERE user_id = ? AND kind = ?').bind(userId, kind),
    db.prepare('INSERT INTO tokens (token_hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)').bind(await digest(token), userId, kind, inDays(days)),
  ])
  return token
}

export async function useToken(db: D1Database, token: string, kind: 'verify' | 'password') {
  const row = await one<{ user_id: number }>(db, 'DELETE FROM tokens WHERE token_hash = ? AND kind = ? AND expires_at > ? RETURNING user_id', await digest(token), kind, now())
  if (!row) throw new UserError('This link has expired or was already used. Please request a new one.')
  return row.user_id
}

export const me = (c: C) => c.get('user')!

const requires = (allowed: (u: User) => boolean): MiddlewareHandler<App> => async (c, next) => {
  const user = c.get('user')
  if (!user) return c.redirect(`/login?next=${encodeURIComponent(c.req.method === 'GET' ? c.req.path : '/dashboard')}`)
  if (!allowed(user)) throw new UserError('Your account does not have access to this page.', 403)
  await next()
}
export const signedIn = requires(() => true)
export const editorOnly = requires((u) => !!(u.is_editor || u.is_admin))
/** For the publisher's pages: they never show who wrote or reviewed a paper. */
export const publisherOnly = requires((u) => !!(u.is_publisher || u.is_admin))
export const adminOnly = requires((u) => !!u.is_admin)

export const limited: MiddlewareHandler<App> = async (c, next) => {
  if (c.req.method === 'POST') {
    const { success } = await c.env.AUTH_LIMIT.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' })
    if (!success) throw new UserError('Too many attempts. Please wait a minute and try again.', 429)
  }
  await next()
}
