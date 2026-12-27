import { Hono } from 'hono'
import { type App, type C, type User, UserError } from '../types'
import { issueToken, limited, safeNext, signIn } from '../lib/auth'
import { now, one, run } from '../lib/db'
import { newAccount, readForm } from '../lib/form'
import { dropNote, googleOn, googlePage, googlePerson, keepNote, readNote } from '../lib/google'
import { mustBeHuman } from '../lib/human'
import { t } from '../lib/i18n'
import { mail } from '../lib/mail'
import { Names, NewAccount } from '../views/account'
import { origin, Page } from '../views/ui'

export const google = new Hono<App>()
const back = (c: C) => `${origin(c)}/login/google/return`
for (const path of ['/login/google', '/login/google/return', '/register/google']) google.use(path, async (c, next) => {
  if (!googleOn(c.env)) throw new UserError('Page not found.', 404)
  await next()
})
google.use('/register/google', limited)

google.get('/login/google', async (c) => c.redirect(await googlePage(c, back(c), safeNext(c.req.query('next') ?? ''))))

const enter = async (c: C, user: User, next: string) => {
  // Two-step sign-in still asks for its code
  await signIn(c, user.id, !!user.totp_on)
  return c.redirect(user.totp_on ? `/login/code?next=${encodeURIComponent(next)}` : next, 303)
}

google.get('/login/google/return', async (c) => {
  if (!(await c.env.AUTH_LIMIT.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' })).success) throw new UserError('Too many attempts. Please wait a minute and try again.', 429)
  const { person, next } = await googlePerson(c, back(c))
  const closed = () => new UserError('This account cannot be used. Please write to the editorial office.', 403)
  const known = await one<User>(c.env.DB, 'SELECT * FROM users WHERE google_sub = ?', person.sub)
  if (known) {
    if (known.disabled) throw closed()
    if (!known.verified_at) return confirm(c, known)
    return enter(c, known, next)
  }
  const holder = await one<User & { google_sub: string | null }>(c.env.DB, 'SELECT * FROM users WHERE email = ?', person.email)
  if (!holder) {
    await keepNote(c, { step: 'join', person, next })
    return c.redirect('/register/google')
  }
  if (holder.disabled) throw closed()
  // An address outside Google may have changed hands since Google checked it, so it opens no existing account
  if (!person.sure || holder.google_sub) throw new UserError('There is already an account with this email address. Please sign in with your email and password.', 409)
  if (!holder.verified_at) {
    // Whoever made an unconfirmed account may not own the address: their password, sessions and links must not stay.
    // The Google account is joined at the first sign-in after the address is confirmed.
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(holder.id), c.env.DB.prepare('DELETE FROM tokens WHERE user_id = ?').bind(holder.id),
      c.env.DB.prepare('UPDATE users SET password_hash = NULL WHERE id = ? AND verified_at IS NULL').bind(holder.id),
    ])
    return confirm(c, holder)
  }
  await run(c.env.DB, 'UPDATE users SET google_sub = ? WHERE id = ? AND google_sub IS NULL', person.sub, holder.id)
  return enter(c, holder, next)
})

/** No account opens before its owner uses the link we email, whatever Google says about the address. */
const confirm = async (c: C, user: Pick<User, 'id' | 'email' | 'given_name' | 'family_name'>) => {
  const token = await issueToken(c.env.DB, user.id, 'verify', 2)
  await mail(c.env.DB, user, 'verify', {}, `${origin(c)}/verify?token=${token}`).run()
  return c.redirect('/check-email?for=account', 303)
}

google.get('/register/google', async (c) => {
  const note = await readNote(c, 'join')
  if (!note) return c.redirect('/register')
  return c.html(<Page c={c} title={t('Create an account')}><div class="panel narrow"><h1>{t('Create an account')}</h1><p>{t('You are signing up with the Google account {email}. Please check your details.', { email: note.person.email })}</p>
    <form method="post" class="fields"><Names given={note.person.given} family={note.person.family} /><NewAccount c={c} /></form></div></Page>)
})
google.post('/register/google', async (c) => {
  const note = await readNote(c, 'join')
  if (!note) throw new UserError('This sign-in has expired. Please start again.', 403)
  const form = await readForm(c)
  await mustBeHuman(c, form)
  const { person } = note
  const created = await one<User>(c.env.DB, `INSERT INTO users (email, google_sub, given_name, family_name, affiliation, country, interests, is_reviewer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING RETURNING *`, person.email, person.sub, ...newAccount(form), now())
  if (!created) throw new UserError('There is already an account with this email address. Please sign in with your email and password.', 409)
  dropNote(c)
  return confirm(c, created)
})
