// The logos of the site and of its emails. Administrators can replace them, and go back to the Association's own.
import { Hono } from 'hono'
import { type App, UserError } from '../types'
import { adminOnly } from '../lib/auth'
import { now } from '../lib/db'
import { readForm } from '../lib/form'
import { asLink, emailLogo, emailLogoSize, IMAGE_ACCEPT, type LogoKey, logoOf, readImage, storedLogo } from '../lib/logos'
import { Office } from '../views/office'
import { Check, Field, HeaderLogo } from '../views/ui'

export const logos = new Hono<App>()
for (const p of ['/editor/logos', '/editor/logos/*']) logos.use(p, adminOnly)
const KEYS = [['header', 'Logo of the website header'], ['email', 'Logo of emails']] as const satisfies readonly (readonly [LogoKey, string])[]

/** The address changes with each new picture, so browsers may keep it for good. */
logos.get('/logo/:key', async (c) => {
  const logo = await storedLogo(c.env.DB, c.req.param('key'))
  if (!logo) throw new UserError('This picture was not found.', 404)
  return new Response(Buffer.from(logo.data, 'base64'), { headers: { 'content-type': logo.mime, 'cache-control': 'public, max-age=31536000, immutable' } })
})
logos.get('/editor/logos', async (c) => {
  const s = c.get('settings')
  const mail = await emailLogo(c.env.DB, s), size = emailLogoSize(s)
  const own = { header: !!logoOf(s, 'header'), email: !!logoOf(s, 'email') }
  return c.html(<Office c={c} title="Logos"><div class="page-head"><div><h1>Logos</h1><p class="muted">PNG or JPG, up to 100 KB each. Without a file of your own, the Association's logo is used. The logo on certificates is under <a href="/editor/certificates">Certificates</a>.</p></div></div>
    <form method="post" enctype="multipart/form-data" class="stack">
      <section class="panel fields"><h2>Website header</h2><div class="logo-try"><span class="on-light"><HeaderLogo s={s} /></span><span class="on-dark"><HeaderLogo s={s} /></span></div><p class="muted">In use now, on the light and the dark design. The name of the journal stands next to it, so a picture without text works best. In the dark design, an uploaded logo gets a white background.</p>
        <Field label={KEYS[0][1]} name="header" type="file" accept={IMAGE_ACCEPT} optional />{own.header && <Check name="header_remove" label="Go back to the Association's logo" />}</section>
      <section class="panel fields"><h2>Emails</h2><div class="logo-try"><span class="on-black"><img src={asLink(mail)} alt="Logo of emails, in use now" width={size.width} height={size.height || undefined} /></span></div><p class="muted">In use now. Emails show it on black, so choose a light logo with a transparent background. A dark logo would be hard to see.</p>
        <Field label={KEYS[1][1]} name="email" type="file" accept={IMAGE_ACCEPT} optional />{own.email && <Check name="email_remove" label="Go back to the Association's logo" />}<p><a href="/editor/emails/test">See it in an email, or send yourself one</a></p></section>
      <div><button class="button">Save</button></div></form></Office>)
})
logos.post('/editor/logos', async (c) => {
  const f = await readForm(c)
  const db = c.env.DB
  // Both are read before anything is saved
  const read = await Promise.all(KEYS.map(async ([key, label]) => [key, label, await readImage(f[key], label)] as const))
  const set = (key: LogoKey, value: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').bind(`logo_${key}`, value)
  const steps = read.flatMap(([key, label, x]) => {
    if (!x) return f[`${key}_remove`] === '1' ? [set(key, ''), db.prepare('DELETE FROM logos WHERE key = ?').bind(key)] : []
    if (!x.width || !x.height) throw new UserError(`${label}: this picture is damaged. Please save it again and choose the new file.`)
    if (Math.max(x.width / x.height, x.height / x.width) > 12) throw new UserError(`${label}: this picture is too long and thin for a logo.`)
    return [db.prepare('INSERT INTO logos (key, mime, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at').bind(key, x.mime, x.data, now()), set(key, `${crypto.randomUUID().slice(0, 8)} ${x.width} ${x.height}`)]
  })
  if (!steps.length) throw new UserError('Please choose a picture first.')
  await db.batch(steps)
  return c.redirect('/editor/logos?ok=saved', 303)
})
