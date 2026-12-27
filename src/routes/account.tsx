import { Hono } from 'hono'
import { type App, type User, UserError } from '../types'
import { checkPassword, hashPassword, issueToken, limited, me, sameSecret, signedIn, signIn, signOut, useToken } from '../lib/auth'
import { now, one, run } from '../lib/db'
import { countries, country, email, orcid, password, readForm, text } from '../lib/form'
import { mail } from '../lib/mail'
import { t } from '../lib/i18n'
import { Check, Field, origin, Page } from '../views/ui'

export const account = new Hono<App>()
for (const path of ['/login', '/register', '/forgot', '/reset', '/verify', '/setup', '/profile/password']) account.use(path, limited)

/** Only paths on this site; "//host" and "/\host" lead elsewhere. */
const safeNext = (next: string) => (/^\/(?![/\\])[\w\-./]*$/.test(next) ? next : '/dashboard')

account.get('/login', (c) => (c.get('user') ? c.redirect('/dashboard') : c.html(<Page c={c} title={t('Sign in')}><div class="panel narrow"><h1>{t('Sign in')}</h1>
  <form method="post" class="fields"><input type="hidden" name="next" value={c.req.query('next') ?? ''} />
    <Field label={t('Email')} name="email" type="email" autocomplete="username" /><Field label={t('Password')} name="password" type="password" autocomplete="current-password" />
    <button class="button">{t('Sign in')}</button><p><a href="/forgot">{t('Forgot your password?')}</a> · <a href="/register">{t('Create an account')}</a></p></form></div></Page>)))
account.post('/login', async (c) => {
  const form = await readForm(c)
  const user = await one<User & { password_hash: string | null }>(c.env.DB, 'SELECT * FROM users WHERE email = ?', text(form, 'email', 'Email'))
  const right = await checkPassword(text(form, 'password', 'Password'), user?.password_hash ?? null)
  if (!user || !right || user.disabled) throw new UserError('The email or password is not correct.')
  if (!user.verified_at) {
    const token = await issueToken(c.env.DB, user.id, 'verify', 2)
    await mail(c.env.DB, user.email, 'Confirm your email address', `Please confirm your email address:\n\n${origin(c)}/verify?token=${token}\n\nThe link works for two days.`).run()
    throw new UserError('Please confirm your email address first. We have sent you a new link.', 403)
  }
  await signIn(c, user.id)
  return c.redirect(safeNext(text(form, 'next', 'Next page', { optional: true })), 303)
})
account.post('/logout', async (c) => { await signOut(c); return c.redirect('/', 303) })

account.get('/register', (c) => c.html(<Page c={c} title={t('Create an account')}><div class="panel narrow"><h1>{t('Create an account')}</h1>
  <form method="post" class="fields">
    <div class="pair"><Field label={t('Given name')} name="given_name" max={100} autocomplete="given-name" /><Field label={t('Family name')} name="family_name" max={100} autocomplete="family-name" /></div>
    <Field label={t('Email')} name="email" type="email" max={254} autocomplete="email" />
    <Field label={t('Password')} name="password" type="password" max={200} autocomplete="new-password" hint={t('At least 12 characters.')} />
    <Field label={t('Affiliation')} name="affiliation" max={300} optional autocomplete="organization" /><Field label={t('Country')} name="country" options={countries()} optional autocomplete="country" />
    <Check name="reviewer" label={t('I am willing to review submissions')} /><Field label={t('Research interests')} name="interests" max={500} optional />
    <Check name="consent" required label={<>{t('I agree that the journal may store these details to manage submissions and reviews.')}{c.get('pages').some((p) => p.slug === 'privacy') && <>{' '}<a href="/p/privacy">{t('Privacy statement')}</a></>}</>} />
    <button class="button">{t('Create account')}</button></form></div></Page>))
account.post('/register', async (c) => {
  const form = await readForm(c)
  const address = email(text(form, 'email', 'Email'))
  const values = [text(form, 'given_name', 'Given name', { max: 100 }), text(form, 'family_name', 'Family name', { max: 100 }), text(form, 'affiliation', 'Affiliation', { optional: true }), country(text(form, 'country', 'Country', { optional: true })), text(form, 'interests', 'Research interests', { max: 500, optional: true })] as const
  if (form.consent !== '1') throw new UserError('Please confirm that the journal may store your details.')
  const hash = await hashPassword(password(text(form, 'password', 'Password')))
  const created = await one<{ id: number }>(c.env.DB, `INSERT INTO users (email, password_hash, given_name, family_name, affiliation, country, interests, is_reviewer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (email) DO NOTHING RETURNING id`, address, hash, ...values, form.reviewer === '1' ? 1 : 0, now())
  // The same answer either way, so the form does not reveal who has an account
  if (created) {
    const token = await issueToken(c.env.DB, created.id, 'verify', 2)
    await mail(c.env.DB, address, 'Confirm your email address', `Dear ${values[0]} ${values[1]},\n\nPlease confirm your email address to finish creating your account:\n\n${origin(c)}/verify?token=${token}\n\nThe link works for two days. If you did not ask for an account, ignore this message.`).run()
  } else {
    await mail(c.env.DB, address, 'You already have an account', `Someone tried to create an account with this address, but you already have one.\n\nSign in: ${origin(c)}/login\nReset your password: ${origin(c)}/forgot`).run()
  }
  return c.redirect('/check-email', 303)
})
account.get('/check-email', (c) => c.html(<Page c={c} title={t('Check your email')}><div class="panel narrow"><h1>{t('Check your email')}</h1><p>{t('We are sending a message with the next step to the address you gave. If it does not arrive, look in the spam folder or contact the editorial office.')}</p></div></Page>))

// A button rather than a visit confirms, because mail scanners open links
account.get('/verify', (c) => c.html(<Page c={c} title={t('Confirm your email')}><div class="panel narrow"><h1>{t('Confirm your email')}</h1><form method="post" class="fields"><input type="hidden" name="token" value={c.req.query('token') ?? ''} /><button class="button">{t('Confirm my address')}</button></form></div></Page>))
account.post('/verify', async (c) => {
  const user = await useToken(c.env.DB, text(await readForm(c), 'token', 'The link'), 'verify')
  await run(c.env.DB, 'UPDATE users SET verified_at = COALESCE(verified_at, ?) WHERE id = ?', now(), user)
  return c.redirect('/login?ok=verified', 303)
})

account.get('/forgot', (c) => c.html(<Page c={c} title={t('Reset your password')}><div class="panel narrow"><h1>{t('Reset your password')}</h1><form method="post" class="fields"><Field label={t('Email')} name="email" type="email" autocomplete="email" /><button class="button">{t('Send a reset link')}</button></form></div></Page>))
account.post('/forgot', async (c) => {
  const user = await one<User>(c.env.DB, 'SELECT * FROM users WHERE email = ? AND disabled = 0', text(await readForm(c), 'email', 'Email'))
  if (user) {
    const token = await issueToken(c.env.DB, user.id, 'password', 1 / 12)
    await mail(c.env.DB, user.email, 'Reset your password', `Choose a new password here:\n\n${origin(c)}/reset?token=${token}\n\nThe link works for two hours. If you did not ask for this, ignore this message.`).run()
  }
  return c.redirect('/check-email', 303)
})
account.get('/reset', (c) => c.html(<Page c={c} title={t('Choose a password')}><div class="panel narrow"><h1>{t('Choose a password')}</h1><form method="post" class="fields"><input type="hidden" name="token" value={c.req.query('token') ?? ''} />
  <Field label={t('New password')} name="password" type="password" max={200} autocomplete="new-password" hint={t('At least 12 characters.')} /><button class="button">{t('Save password')}</button></form></div></Page>))
account.post('/reset', async (c) => {
  const form = await readForm(c)
  const hash = await hashPassword(password(text(form, 'password', 'Password')))
  const user = await useToken(c.env.DB, text(form, 'token', 'The link'), 'password')
  // The link arrived by email, so it also confirms the address. Every open session ends.
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, verified_at = COALESCE(verified_at, ?) WHERE id = ?').bind(hash, now(), user),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user),
  ])
  return c.redirect('/login?ok=password', 303)
})

account.get('/profile', signedIn, (c) => {
  const u = me(c)
  return c.html(<Page c={c} title={t('Profile')}><div class="narrow"><h1>{t('Profile')}</h1><form method="post" class="panel fields">
    <p class="muted">{t('Signed in as')}{' '}{u.email}</p>
    <div class="pair"><Field label={t('Given name')} name="given_name" value={u.given_name} max={100} /><Field label={t('Family name')} name="family_name" value={u.family_name} max={100} /></div>
    <Field label={t('Affiliation')} name="affiliation" value={u.affiliation} optional /><Field label={t('Country')} name="country" value={u.country} options={countries()} optional /><Field label={t('ORCID iD')} name="orcid" value={u.orcid} optional hint={t('For example 0000-0002-1825-0097')} />
    <Check name="reviewer" checked={!!u.is_reviewer} label={t('I am willing to review submissions')} /><Field label={t('Research interests')} name="interests" value={u.interests} max={500} optional /><button class="button">{t('Save')}</button></form>
    <form method="post" action="/profile/password" class="panel fields"><h2>{t('Change password')}</h2><Field label={t('Current password')} name="current" type="password" autocomplete="current-password" /><Field label={t('New password')} name="password" type="password" max={200} autocomplete="new-password" hint={t('At least 12 characters. This signs you out everywhere.')} /><button class="button quiet">{t('Change password')}</button></form></div></Page>)
})
account.post('/profile', signedIn, async (c) => {
  const f = await readForm(c)
  await run(c.env.DB, 'UPDATE users SET given_name = ?, family_name = ?, affiliation = ?, country = ?, orcid = ?, interests = ?, is_reviewer = ? WHERE id = ?', text(f, 'given_name', 'Given name', { max: 100 }), text(f, 'family_name', 'Family name', { max: 100 }),
    text(f, 'affiliation', 'Affiliation', { optional: true }), country(text(f, 'country', 'Country', { optional: true })), orcid(text(f, 'orcid', 'ORCID iD', { optional: true })), text(f, 'interests', 'Research interests', { max: 500, optional: true }), f.reviewer === '1' ? 1 : 0, me(c).id)
  return c.redirect('/profile?ok=saved', 303)
})
account.post('/profile/password', signedIn, async (c) => {
  const f = await readForm(c)
  const row = await one<{ password_hash: string }>(c.env.DB, 'SELECT password_hash FROM users WHERE id = ?', me(c).id)
  if (!(await checkPassword(text(f, 'current', 'Current password'), row!.password_hash))) throw new UserError('The current password is not correct.')
  const hash = await hashPassword(password(text(f, 'password', 'New password')))
  await c.env.DB.batch([c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, me(c).id), c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me(c).id)])
  return c.redirect('/login?ok=password', 303)
})

// First administrator. Works only with the SETUP_TOKEN secret and while there is no administrator.
const needsSetup = async (db: D1Database, token?: string) => !!token && !(await one(db, 'SELECT 1 FROM users WHERE is_admin = 1'))
account.get('/setup', async (c) => {
  if (!(await needsSetup(c.env.DB, c.env.SETUP_TOKEN))) throw new UserError('Page not found.', 404)
  return c.html(<Page c={c} title={t('Set up')}><div class="panel narrow"><h1>{t('Create the first administrator')}</h1><form method="post" class="fields"><Field label={t('Setup token')} name="token" type="password" autocomplete="off" hint={t('The SETUP_TOKEN secret you set in Cloudflare.')} />
    <div class="pair"><Field label={t('Given name')} name="given_name" /><Field label={t('Family name')} name="family_name" /></div><Field label={t('Email')} name="email" type="email" autocomplete="username" /><Field label={t('Password')} name="password" type="password" autocomplete="new-password" hint={t('At least 12 characters.')} /><button class="button">{t('Create administrator')}</button></form></div></Page>)
})
account.post('/setup', async (c) => {
  if (!(await needsSetup(c.env.DB, c.env.SETUP_TOKEN))) throw new UserError('Page not found.', 404)
  const f = await readForm(c)
  if (!(await sameSecret(text(f, 'token', 'Setup token'), c.env.SETUP_TOKEN!))) throw new UserError('The setup token is not correct.', 403)
  const hash = await hashPassword(password(text(f, 'password', 'Password')))
  const user = await one<{ id: number }>(c.env.DB, `INSERT INTO users (email, password_hash, given_name, family_name, is_admin, is_editor, verified_at, created_at) SELECT ?, ?, ?, ?, 1, 1, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_admin = 1)
    ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, is_admin = 1, is_editor = 1, verified_at = excluded.verified_at RETURNING id`, email(text(f, 'email', 'Email')), hash, text(f, 'given_name', 'Given name'), text(f, 'family_name', 'Family name'), now(), now())
  if (!user) throw new UserError('An administrator already exists.', 409)
  await signIn(c, user.id)
  return c.redirect('/editor/settings?ok=welcome', 303)
})
