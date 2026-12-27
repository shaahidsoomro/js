// Readers ask for new issues by email, confirm their address, and leave with one click
import { Hono } from 'hono'
import { type App, UserError } from '../types'
import { limited, newToken } from '../lib/auth'
import { stopLink } from '../lib/alerts'
import { inDays, now, one, run } from '../lib/db'
import { email, readForm, text } from '../lib/form'
import { mustBeHuman } from '../lib/human'
import { t } from '../lib/i18n'
import { mail } from '../lib/mail'
import { Human } from '../views/account'
import { Check, Field, origin, Page } from '../views/ui'

export const alerts = new Hono<App>()
// Only signing up sends email to an address someone types. The other forms need a secret, and mail programs post many at once
alerts.use('/alerts', limited)

const TOKEN = /^[\w-]{43}$/
const GONE = 'This link has expired or was already used. Please request a new one.'

alerts.get('/alerts', (c) => c.html(<Page c={c} title={t('New issues by email')}><div class="panel narrow"><h1>{t('New issues by email')}</h1>
  <p>{t('Get one email when a new issue is published, with its articles. Nothing else is sent, and every email has a link to stop.')}</p>
  <form method="post" class="fields"><Field label={t('Email')} name="email" type="email" max={254} autocomplete="email" value={c.get('user')?.email} />
    <Check name="consent" required label={<>{t('I agree that the journal may store my address to send me new issues.')}{c.get('pages').some((p) => p.slug === 'privacy') && <>{' '}<a href="/p/privacy">{t('Privacy statement')}</a></>}</>} />
    <Human c={c} /><div><button class="button">{t('Send me new issues')}</button></div></form>
  <p class="muted">{t('You can also follow new articles with a feed reader:')}{' '}<a href="/rss.xml">{t('RSS feed')}</a></p></div></Page>))
alerts.post('/alerts', async (c) => {
  const f = await readForm(c)
  await mustBeHuman(c, f)
  const address = email(text(f, 'email', 'Email'))
  if (f.consent !== '1') throw new UserError('Please confirm that the journal may store your address.')
  // Someone on the list gets no message, and nobody gets more than one an hour. The answer is the same for all, so it does not say who is on the list
  const row = await one<{ token: string }>(c.env.DB, `INSERT INTO subscribers (email, token, asked_at) VALUES (?, ?, ?)
    ON CONFLICT (email) DO UPDATE SET asked_at = excluded.asked_at WHERE confirmed_at IS NULL AND asked_at < ? RETURNING token`, address, newToken(), now(), inDays(-1 / 24))
  if (row) await mail(c.env.DB, { email: address, given_name: '', family_name: '' }, 'alert_confirm', {}, `${origin(c)}/alerts/confirm?token=${row.token}`).run()
  return c.redirect('/alerts?ok=alertsent', 303)
})

// Buttons rather than visits, because mail scanners open links
alerts.get('/alerts/confirm', (c) => c.html(<Page c={c} title={t('Confirm your email')}><div class="panel narrow"><h1>{t('Confirm your email')}</h1><p>{t('Press the button to get an email when a new issue is published.')}</p>
  <form method="post" class="fields"><input type="hidden" name="token" value={c.req.query('token') ?? ''} /><div><button class="button">{t('Confirm my address')}</button></div></form></div></Page>))
alerts.post('/alerts/confirm', async (c) => {
  const token = text(await readForm(c), 'token', 'The link')
  if (!TOKEN.test(token) || !(await one(c.env.DB, 'UPDATE subscribers SET confirmed_at = COALESCE(confirmed_at, ?) WHERE token = ? RETURNING id', now(), token))) throw new UserError(GONE)
  return c.redirect('/alerts?ok=alerton', 303)
})

alerts.get('/alerts/stop', (c) => {
  const token = c.req.query('token') ?? ''
  return c.html(<Page c={c} title={t('Stop these emails')}><div class="panel narrow"><h1>{t('Stop these emails')}</h1><p>{t('Press the button to delete your address from the list of readers.')}</p>
    <form method="post" action={stopLink('', encodeURIComponent(token))} class="fields"><div><button class="button">{t('Delete my address')}</button></div></form></div></Page>)
})
/** Also called by mail programs, which show their own button for the List-Unsubscribe header. */
alerts.post('/alerts/stop', async (c) => {
  const token = c.req.query('token') ?? ''
  const gone = TOKEN.test(token) ? await one<{ email: string }>(c.env.DB, 'DELETE FROM subscribers WHERE token = ? RETURNING email', token) : null
  if (gone) await run(c.env.DB, "DELETE FROM outbox WHERE recipient = ? AND template IN ('alert', 'alert_confirm') AND sent_at IS NULL", gone.email)
  // Twice is no mistake: the address is off the list either way
  return c.redirect('/alerts?ok=alertoff', 303)
})
