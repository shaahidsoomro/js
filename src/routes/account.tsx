import { Hono } from 'hono'
import { type App, type User, UserError } from '../types'
import { checkPassword, countTry, forgetTries, hashPassword, issueToken, limited, me, safeNext, sameSecret, signedIn, signIn, signOut, useToken } from '../lib/auth'
import { inDays, now, one, run } from '../lib/db'
import { countries, country, email, newAccount, orcid, password, readForm, text } from '../lib/form'
import { releaseNews } from '../lib/digest'
import { mustBeHuman } from '../lib/human'
import { mail } from '../lib/mail'
import { t } from '../lib/i18n'
import { Human, Names, NewAccount, WithGoogle } from '../views/account'
import { Check, Field, origin, Page } from '../views/ui'

export const account = new Hono<App>()
for (const path of ['/login', '/register', '/forgot', '/reset', '/verify', '/setup', '/profile/password']) account.use(path, limited)

account.get('/login', (c) => (c.get('user') ? c.redirect('/dashboard') : c.html(<Page c={c} title={t('Sign in')}><div class="panel narrow"><h1>{t('Sign in')}</h1><WithGoogle c={c} label={t('Sign in with Google')} next={c.req.query('next')} />
  <form method="post" class="fields"><input type="hidden" name="next" value={c.req.query('next') ?? ''} />
    <Field label={t('Email')} name="email" type="email" autocomplete="username" /><Field label={t('Password')} name="password" type="password" autocomplete="current-password" />
    <button class="button">{t('Sign in')}</button><p><a href="/forgot">{t('Forgot your password?')}</a> · <a href="/register">{t('Create an account')}</a></p></form></div></Page>)))
account.post('/login', async (c) => {
  const form = await readForm(c)
  const address = text(form, 'email', 'Email')
  await countTry(c.env.DB, address)
  const user = await one<User & { password_hash: string | null }>(c.env.DB, 'SELECT * FROM users WHERE email = ?', address)
  const right = await checkPassword(text(form, 'password', 'Password'), user?.password_hash ?? null)
  if (!user || !right || user.disabled) throw new UserError('The email or password is not correct.')
  await (await forgetTries(c.env.DB, address)).run()
  if (!user.verified_at) {
    // One link an hour. Otherwise signing in again and again would fill the mailbox of whoever owns the address
    if (await one(c.env.DB, "SELECT 1 FROM tokens WHERE user_id = ? AND kind = 'verify' AND expires_at > ?", user.id, inDays(2 - 1 / 24))) throw new UserError('Please confirm your email address first. We sent you a link less than an hour ago. Please look in your inbox and your spam folder.', 403)
    const token = await issueToken(c.env.DB, user.id, 'verify', 2)
    await mail(c.env.DB, user, 'verify', {}, `${origin(c)}/verify?token=${token}`).run()
    throw new UserError('Please confirm your email address first. We have sent you a new link.', 403)
  }
  const next = safeNext(text(form, 'next', 'Next page', { optional: true }))
  await signIn(c, user.id, !!user.totp_on)
  return c.redirect(user.totp_on ? `/login/code?next=${encodeURIComponent(next)}` : next, 303)
})
account.post('/logout', async (c) => { await signOut(c); return c.redirect('/', 303) })

account.get('/register', (c) => c.html(<Page c={c} title={t('Create an account')}><div class="panel narrow"><h1>{t('Create an account')}</h1><WithGoogle c={c} label={t('Sign up with Google')} />
  <form method="post" class="fields">
    <Names />
    <Field label={t('Email')} name="email" type="email" max={254} autocomplete="email" />
    <Field label={t('Password')} name="password" type="password" max={200} autocomplete="new-password" hint={t('At least 12 characters.')} />
    <NewAccount c={c} /></form></div></Page>))
account.post('/register', async (c) => {
  const form = await readForm(c)
  await mustBeHuman(c, form)
  const address = email(text(form, 'email', 'Email'))
  const values = newAccount(form)
  const hash = await hashPassword(password(text(form, 'password', 'Password')))
  const created = await one<{ id: number }>(c.env.DB, `INSERT INTO users (email, password_hash, given_name, family_name, affiliation, country, interests, is_reviewer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (email) DO NOTHING RETURNING id`, address, hash, ...values, now())
  // The same answer either way, so the form does not reveal who has an account
  if (created) {
    const token = await issueToken(c.env.DB, created.id, 'verify', 2)
    await mail(c.env.DB, { email: address, given_name: values[0]!, family_name: values[1]! }, 'verify', {}, `${origin(c)}/verify?token=${token}`).run()
  } else {
    const holder = await one<User>(c.env.DB, 'SELECT * FROM users WHERE email = ?', address)
    if (holder) await mail(c.env.DB, holder, 'exists', {}, `${origin(c)}/login`).run()
  }
  return c.redirect('/check-email?for=account', 303)
})
account.get('/check-email', (c) => c.html(<Page c={c} title={t('Check your email')}><div class="panel narrow"><h1>{t('Check your email')}</h1><p>{t('We are sending a message with the next step to the address you gave. If it does not arrive, look in the spam folder or contact the editorial office.')}</p>{c.req.query('for') === 'account' && <p><strong>{t('Your account is not active until you open the link in that message. The link works for two days.')}</strong></p>}</div></Page>))

// A button rather than a visit confirms, because mail scanners open links
account.get('/verify', (c) => c.html(<Page c={c} title={t('Confirm your email')}><div class="panel narrow"><h1>{t('Confirm your email')}</h1><form method="post" class="fields"><input type="hidden" name="token" value={c.req.query('token') ?? ''} /><button class="button">{t('Confirm my address')}</button></form></div></Page>))
account.post('/verify', async (c) => {
  const user = await useToken(c.env.DB, text(await readForm(c), 'token', 'The link'), 'verify')
  const ready = await one<User>(c.env.DB, 'UPDATE users SET verified_at = ? WHERE id = ? AND verified_at IS NULL RETURNING *', now(), user)
  if (ready) await mail(c.env.DB, ready, 'welcome', {}, `${origin(c)}/dashboard`).run()
  return c.redirect('/login?ok=verified', 303)
})

account.get('/forgot', (c) => c.html(<Page c={c} title={t('Reset your password')}><div class="panel narrow"><h1>{t('Reset your password')}</h1><form method="post" class="fields"><Field label={t('Email')} name="email" type="email" autocomplete="email" /><Human c={c} /><button class="button">{t('Send a reset link')}</button></form></div></Page>))
account.post('/forgot', async (c) => {
  const form = await readForm(c)
  await mustBeHuman(c, form)
  const user = await one<User>(c.env.DB, 'SELECT * FROM users WHERE email = ? AND disabled = 0', text(form, 'email', 'Email'))
  if (user) {
    const token = await issueToken(c.env.DB, user.id, 'password', 1 / 12)
    await mail(c.env.DB, user, 'password', {}, `${origin(c)}/reset?token=${token}`).run()
  }
  return c.redirect('/check-email', 303)
})
account.get('/reset', (c) => c.html(<Page c={c} title={t('Choose a password')}><div class="panel narrow"><h1>{t('Choose a password')}</h1><form method="post" class="fields"><input type="hidden" name="token" value={c.req.query('token') ?? ''} />
  <Field label={t('New password')} name="password" type="password" max={200} autocomplete="new-password" hint={t('At least 12 characters.')} /><button class="button">{t('Save password')}</button></form></div></Page>))
account.post('/reset', async (c) => {
  const form = await readForm(c)
  const hash = await hashPassword(password(text(form, 'password', 'Password')))
  const user = await useToken(c.env.DB, text(form, 'token', 'The link'), 'password')
  // The link arrived by email, so it also confirms the address. A Google account joined before that may be someone else's. Every open session ends.
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash = ?, google_sub = CASE WHEN verified_at IS NULL THEN NULL ELSE google_sub END, verified_at = COALESCE(verified_at, ?) WHERE id = ?').bind(hash, now(), user),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user),
    await forgetTries(c.env.DB, (await one<{ email: string }>(c.env.DB, 'SELECT email FROM users WHERE id = ?', user))!.email),
  ])
  return c.redirect('/login?ok=password', 303)
})

account.get('/profile', signedIn, async (c) => {
  const u = me(c)
  const has = (await one<{ password: number; google: number }>(c.env.DB, 'SELECT password_hash IS NOT NULL AS password, google_sub IS NOT NULL AS google FROM users WHERE id = ?', u.id))!
  return c.html(<Page c={c} title={t('Profile')}><div class="narrow"><h1>{t('Profile')}</h1><form method="post" class="panel fields">
    <p class="muted">{t('Signed in as')}{' '}{u.email}{!!has.google && <>. {t('You can sign in with Google.')}</>}</p>
    <div class="pair"><Field label={t('Given name')} name="given_name" value={u.given_name} max={100} /><Field label={t('Family name')} name="family_name" value={u.family_name} max={100} /></div>
    <Field label={t('Affiliation')} name="affiliation" value={u.affiliation} optional /><Field label={t('Country')} name="country" value={u.country} options={countries()} optional /><Field label={t('ORCID iD')} name="orcid" value={u.orcid} optional hint={t('For example 0000-0002-1825-0097')} />
    <Check name="reviewer" checked={!!u.is_reviewer} label={t('I am willing to review submissions')} /><Field label={t('Research interests')} name="interests" value={u.interests} max={500} optional /><Field label={t('People and institutions you should not review')} name="conflicts" value={u.conflicts} max={1000} rows={3} optional hint={t('For example close colleagues, relatives or former supervisors. Editors see this when they choose reviewers.')} />
    {!!(u.is_editor || u.is_admin || u.is_copyeditor) && <Field label={t('News about submissions')} name="digest" value={u.digest} optional options={[['', t('One email for each')], ['daily', t('One summary a day')], ['weekly', t('One summary a week')]]} hint={t('Invitations to review, decisions on your own work and account messages always come at once.')} />}<button class="button">{t('Save')}</button></form>
    {has.password ? <form method="post" action="/profile/password" class="panel fields"><h2>{t('Change password')}</h2><Field label={t('Current password')} name="current" type="password" autocomplete="current-password" /><Field label={t('New password')} name="password" type="password" max={200} autocomplete="new-password" hint={t('At least 12 characters. This signs you out everywhere.')} /><button class="button quiet">{t('Change password')}</button></form>
      : <section class="panel"><h2>{t('Password')}</h2><p>{t('This account has no password. To sign in without Google as well, choose one through a link we email to you.')}</p><p><a class="button quiet" href="/forgot">{t('Choose a password')}</a></p></section>}
    <section class="panel"><h2>{t('Two-step sign-in')}</h2><p><span class={`status ${u.totp_on ? 'good' : ''}`}>{u.totp_on ? t('On') : t('Off')}</span></p><p>{t('With this on, signing in needs your password and a code from your phone. Someone who learns your password still cannot get in.')}{!!has.google && <> {t('Signing in with Google needs the code too.')}</>}</p><p><a class="button quiet" href="/profile/two-step">{u.totp_on ? t('Change') : t('Set up')}</a></p></section></div></Page>)
})
account.post('/profile', signedIn, async (c) => {
  const f = await readForm(c)
  const digest = f.digest === 'daily' || f.digest === 'weekly' ? f.digest : ''
  await run(c.env.DB, 'UPDATE users SET given_name = ?, family_name = ?, affiliation = ?, country = ?, orcid = ?, interests = ?, conflicts = ?, is_reviewer = ?, digest = ?, digest_at = CASE WHEN digest = ? THEN digest_at ELSE ? END WHERE id = ?', text(f, 'given_name', 'Given name', { max: 100 }), text(f, 'family_name', 'Family name', { max: 100 }),
    text(f, 'affiliation', 'Affiliation', { optional: true }), country(text(f, 'country', 'Country', { optional: true })), orcid(text(f, 'orcid', 'ORCID iD', { optional: true })), text(f, 'interests', 'Research interests', { max: 500, optional: true }), text(f, 'conflicts', 'People and institutions you should not review', { max: 1000, optional: true }), f.reviewer === '1' ? 1 : 0, digest, digest, now(), me(c).id)
  if (!digest) await releaseNews(c.env.DB, me(c).email).run()
  return c.redirect('/profile?ok=saved', 303)
})
account.post('/profile/password', signedIn, async (c) => {
  const f = await readForm(c)
  const row = await one<{ password_hash: string | null }>(c.env.DB, 'SELECT password_hash FROM users WHERE id = ?', me(c).id)
  if (!(await checkPassword(text(f, 'current', 'Current password'), row!.password_hash))) throw new UserError('The current password is not correct.')
  const hash = await hashPassword(password(text(f, 'password', 'New password')))
  await c.env.DB.batch([c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, me(c).id), c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(me(c).id),
    // A link that was sent earlier must not change the password again
    c.env.DB.prepare("DELETE FROM tokens WHERE user_id = ? AND kind = 'password'").bind(me(c).id)])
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
