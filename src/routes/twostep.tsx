import { Hono } from 'hono'
import { raw } from 'hono/html'
import { encode } from 'uqr'
import { type App, type C, UserError } from '../types'
import { checkCode, digest, endOtherSessions, limited, me, pendingUser, safeNext, signedIn, signIn } from '../lib/auth'
import { one, run } from '../lib/db'
import { readForm, text } from '../lib/form'
import { t } from '../lib/i18n'
import { appAddress, newRecoveryCodes, newSecret, stepOf } from '../lib/totp'
import { Field, Page } from '../views/ui'

export const twostep = new Hono<App>()
for (const path of ['/login/code', '/profile/two-step', '/profile/two-step/*']) twostep.use(path, limited)
twostep.use('/profile/two-step', signedIn)
twostep.use('/profile/two-step/*', signedIn)

const Code = ({ hint }: { hint?: string }) => <Field label={t('Code')} name="code" max={20} autocomplete="one-time-code" hint={hint} />
const clean = (code: string) => code.replace(/\s/g, '')

// ---------- Second step of signing in ----------
twostep.get('/login/code', async (c) => {
  if (!(await pendingUser(c))) return c.redirect('/login')
  return c.html(<Page c={c} title={t('Enter your code')}><div class="panel narrow"><h1>{t('Enter your code')}</h1><form method="post" class="fields"><input type="hidden" name="next" value={c.req.query('next') ?? ''} />
    <Code hint={t('The six digits in your authenticator app. If you do not have your phone, use one of your recovery codes.')} /><button class="button">{t('Sign in')}</button></form>
    <p class="muted space">{t('If you have lost both, ask an administrator of the journal to turn off two-step sign-in for you.')}</p></div></Page>)
})
twostep.post('/login/code', async (c) => {
  const f = await readForm(c)
  const code = clean(text(f, 'code', 'Code', { max: 40 }))
  const user = await pendingUser(c, true)
  if (!user) throw new UserError('Please sign in again with your email and password.', 403)
  // Counted for each account too, so that many computers together cannot guess
  if (!(await c.env.AUTH_LIMIT.limit({ key: `code:${user.id}` })).success) throw new UserError('Too many attempts. Please wait a minute and try again.', 429)
  if (!(await checkCode(c, user, code))) throw new UserError('This code is not correct or was already used.')
  await signIn(c, user.id)
  return c.redirect(safeNext(text(f, 'next', 'Next page', { optional: true })), 303)
})

// ---------- Turning it on and off ----------
const codesLeft = async (c: C) => (await one<{ n: number }>(c.env.DB, 'SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ?', me(c).id))!.n

/** A QR code as one shape, black on white in every colour mode so that phones can read it. */
function Qr({ value }: { value: string }) {
  const { data, size } = encode(value, { ecc: 'M', border: 3 })
  const path = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('')
  return raw(`<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${t('QR code')}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`)
}

twostep.get('/profile/two-step', async (c) => {
  const u = me(c)
  if (!u.totp_on) {
    // The key stays the same until it is in use, so that reloading does not make the app's entry useless
    if (!u.totp_secret) await run(c.env.DB, "UPDATE users SET totp_secret = ? WHERE id = ? AND totp_secret = ''", newSecret(), u.id)
    const secret = (await one<{ totp_secret: string }>(c.env.DB, 'SELECT totp_secret FROM users WHERE id = ?', u.id))!.totp_secret
    return c.html(<Page c={c} title={t('Two-step sign-in')}><div class="narrow"><h1>{t('Two-step sign-in')}</h1><section class="panel prose">
      <p>{t('With this on, signing in needs your password and a code from your phone. Someone who learns your password still cannot get in.')}</p>
      <ol><li>{t('Install an authenticator app, such as Google Authenticator, Microsoft Authenticator or any other.')}</li><li>{t('In the app, add an account and scan this code.')}</li></ol>
      <Qr value={appAddress(secret, u.email, c.get('settings').acronym || 'Journal')} />
      <details><summary>{t('I cannot scan it')}</summary><p>{t('Type this key into the app:')}</p><p class="mono" dir="ltr">{secret.replace(/(.{4})(?=.)/g, '$1 ')}</p></details></section>
      <form method="post" class="panel fields"><Code hint={t('Type the six digits that the app now shows.')} /><div><button class="button">{t('Turn on')}</button></div></form></div></Page>)
  }
  const left = await codesLeft(c)
  return c.html(<Page c={c} title={t('Two-step sign-in')}><div class="narrow"><h1>{t('Two-step sign-in')}</h1>
    <p><span class="status good">{t('On')}</span></p>
    {/* A plain form, because the answer shows the codes */}
    <form method="post" action="/profile/two-step/codes" class="panel fields" data-plain><h2>{t('Recovery codes')}</h2>{left ? <p>{t('You have {n} unused recovery codes. New codes replace them.', { n: left })}</p> : <p class="warning">{t('You have no recovery codes. Create them now, or you cannot sign in if you lose your phone.')}</p>}
      {left > 0 && <Code />}<div><button class="button">{t('Create recovery codes')}</button></div></form>
    <form method="post" action="/profile/two-step/off" class="panel fields"><h2>{t('Turn off')}</h2><Field label={t('Code')} name="code" id="f-off" max={20} autocomplete="one-time-code" /><div><button class="button danger">{t('Turn off two-step sign-in')}</button></div></form></div></Page>)
})
twostep.post('/profile/two-step', async (c) => {
  const u = me(c)
  const step = u.totp_secret ? stepOf(u.totp_secret, clean(text(await readForm(c), 'code', 'Code', { max: 20 }))) : 0
  if (!step) throw new UserError('This code is not correct. Check that the time on your phone is right, and enter the newest code.')
  if (!(await run(c.env.DB, "UPDATE users SET totp_on = 1, totp_step = ?, code_fails = 0, code_locked_until = '' WHERE id = ? AND totp_on = 0 AND totp_secret = ?", step, u.id, u.totp_secret))) throw new UserError('Two-step sign-in is already on.', 409)
  await endOtherSessions(c, u.id)
  return c.redirect('/profile/two-step?ok=twostep', 303)
})
const confirmed = async (c: C) => {
  if (!me(c).totp_on) throw new UserError('Two-step sign-in is off.', 409)
  if (!(await checkCode(c, me(c), clean(text(await readForm(c), 'code', 'Code', { max: 40 }))))) throw new UserError('This code is not correct or was already used.')
}
twostep.post('/profile/two-step/codes', async (c) => {
  const u = me(c)
  if (!u.totp_on || await codesLeft(c)) await confirmed(c)
  const codes = newRecoveryCodes()
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(u.id), ...await Promise.all(codes.map(async (x) => c.env.DB.prepare('INSERT INTO recovery_codes (code_hash, user_id) VALUES (?, ?)').bind(await digest(x.replace(/-/g, '')), u.id)))])
  c.header('cache-control', 'no-store')
  return c.html(<Page c={c} title={t('Recovery codes')}><div class="narrow"><h1>{t('Recovery codes')}</h1><section class="panel"><p>{t('Each code works once instead of the code from your phone. Print them or keep them in a password manager. They are not shown again.')}</p>
    <pre class="codes mono" id="codes" dir="ltr">{codes.join('\n')}</pre><div class="row"><button type="button" class="button" data-copy-from="codes">{t('Copy')}</button><a class="button quiet" href="/profile">{t('Done')}</a></div></section></div></Page>)
})
twostep.post('/profile/two-step/off', async (c) => {
  await confirmed(c)
  await c.env.DB.batch(turnOff(c.env.DB, me(c).id))
  return c.redirect('/profile?ok=twostepoff', 303)
})
export const turnOff = (db: D1Database, user: number) => [
  db.prepare("UPDATE users SET totp_on = 0, totp_secret = '', totp_step = 0, code_fails = 0, code_locked_until = '' WHERE id = ?").bind(user), db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(user),
]
