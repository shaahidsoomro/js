import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { type C, type Env, UserError } from '../types'
import { newToken, sameSecret } from './auth'
import { email } from './form'

/**
 * Signing in with Google. Its client is not the one that sends email: that one belongs to the
 * Workspace alone, and this one must be open to every Google account.
 */
export const googleOn = (env: Env) => !!env.GOOGLE_SIGNIN_CLIENT_ID && !!env.GOOGLE_SIGNIN_CLIENT_SECRET

/** What Google says about a person. `sure`: Google runs this address, so its word is proof of who owns it now. */
export interface Person { sub: string; email: string; given: string; family: string; sure: boolean }
type Note = { step: 'go'; state: string; nonce: string; next: string } | { step: 'join'; person: Person; next: string }

// ---------- A short note in the browser, signed so that nobody can alter it ----------
const MINUTES = 15
const secure = (c: C) => new URL(c.req.url).protocol === 'https:'
const cookie = (c: C) => (secure(c) ? '__Host-google' : 'google')
export const keepNote = (c: C, note: Note) =>
  setSignedCookie(c, cookie(c), Buffer.from(JSON.stringify({ ...note, until: Date.now() + MINUTES * 60_000 })).toString('base64url'), c.env.GOOGLE_SIGNIN_CLIENT_SECRET!, { path: '/', httpOnly: true, secure: secure(c), sameSite: 'Lax', maxAge: MINUTES * 60 })
export async function readNote<S extends Note['step']>(c: C, step: S) {
  const value = await getSignedCookie(c, c.env.GOOGLE_SIGNIN_CLIENT_SECRET!, cookie(c))
  if (!value) return null
  const note = JSON.parse(Buffer.from(value, 'base64url').toString()) as Note & { until: number }
  return note.step === step && note.until > Date.now() ? note as unknown as Extract<Note, { step: S }> : null
}
export const dropNote = (c: C) => deleteCookie(c, cookie(c), { path: '/', secure: secure(c) })

/** Google's page, where the person chooses an account. */
export async function googlePage(c: C, back: string, next: string) {
  const [state, nonce] = [newToken(), newToken()]
  await keepNote(c, { step: 'go', state, nonce, next })
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: c.env.GOOGLE_SIGNIN_CLIENT_ID!, redirect_uri: back, response_type: 'code', scope: 'openid email profile', state, nonce, prompt: 'select_account' })}`
}

/** The person who came back from Google. */
export async function googlePerson(c: C, back: string) {
  const note = await readNote(c, 'go')
  dropNote(c)
  if (!note || !(await sameSecret(c.req.query('state') ?? '', note.state))) throw new UserError('This sign-in has expired. Please start again.', 403)
  const code = c.req.query('code')
  if (!code) throw new UserError('You were not signed in, because Google permission was not given.')
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: c.env.GOOGLE_SIGNIN_CLIENT_ID!, client_secret: c.env.GOOGLE_SIGNIN_CLIENT_SECRET!, grant_type: 'authorization_code', code, redirect_uri: back }) })
  const answer = await response.json<{ id_token?: string; error?: string }>().catch(() => ({ error: 'unreadable' }) as { id_token?: string; error?: string })
  const failed = () => new UserError('Google sign-in did not work. Please try again, or use your email and password.', 503)
  if (!response.ok || !answer.id_token) { console.error(`Google sign-in: ${response.status} ${answer.error ?? ''}`); throw failed() }
  // The answer came straight from Google over HTTPS, so its signature needs no further check
  const says = JSON.parse(Buffer.from(answer.id_token.split('.')[1] ?? '', 'base64url').toString() || '{}') as Record<string, unknown>
  const word = (name: string) => (typeof says[name] === 'string' ? says[name] : '')
  if (word('aud') !== c.env.GOOGLE_SIGNIN_CLIENT_ID || !/^(https:\/\/)?accounts\.google\.com$/.test(word('iss')) || word('nonce') !== note.nonce || !(Number(says.exp) * 1000 > Date.now()) || !word('sub')) throw failed()
  if (says.email_verified !== true) throw new UserError('Google has not confirmed the email address of this account. Please use your email and a password.', 403)
  const address = email(word('email'))
  const person: Person = { sub: word('sub'), email: address, given: word('given_name').slice(0, 100), family: word('family_name').slice(0, 100), sure: /@(gmail|googlemail)\.com$/.test(address) || !!word('hd') }
  return { person, next: note.next }
}
