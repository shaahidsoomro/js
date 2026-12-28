import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { type App, type C, type Env, type PageLink, type Settings, type User, UserError } from './types'
import { currentUser } from './lib/auth'
import { inDays, now, one, run } from './lib/db'
import { TURNSTILE } from './lib/human'
import { type Lang, LANGS, t, withLang } from './lib/i18n'
import { backup, backupData } from './lib/backup'
import { deliver } from './lib/mail'
import { active, PLUGINS } from './plugins'
import { account } from './routes/account'
import { editor } from './routes/editor'
import { drafts } from './routes/drafts'
import { feeds } from './routes/feeds'
import { google } from './routes/google'
import { indexing } from './routes/indexing'
import { publisher } from './routes/publisher'
import { certificates } from './routes/certificates'
import { logos } from './routes/logos'
import { reviewTools } from './routes/reviewtools'
import { log } from './routes/log'
import { integrity } from './routes/integrity'
import { record } from './lib/audit'
import { identifiers } from './routes/identifiers'
import { office } from './routes/office'
import { stages } from './routes/stages'
import { production } from './routes/production'
import { twostep } from './routes/twostep'
import { publicRoutes } from './routes/public'
import { workspace } from './routes/workspace'
import { dashboard } from './routes/dashboard'
import { everyday } from './routes/everyday'
import { issues } from './routes/issues'
import { practice } from './routes/practice'
import { alerts } from './routes/alerts'
import { guests } from './routes/guests'
import { addressOf, isRole, practiceEnv, REAL_ONLY } from './lib/practice'
import { isEditor, origin } from './lib/access'
import { countVisit, frontOf, frontQueries, isVisit, mayKeep } from './lib/front'
import { sendAlerts } from './lib/alerts'
import { publishDue } from './lib/publish'
import { daily } from './daily'
import { Page } from './views/ui'

const app = new Hono<App>()

app.use(async (c, next) => {
  await next()
  // Browsers show a PDF in a built-in viewer, which a page policy can block
  if (c.res.headers.get('content-type') === 'application/pdf') c.res.headers.delete('content-security-policy')
  if (c.get('email')) {
    // An email carries its own style sheet, and is shown only inside the Emails page
    c.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'; sandbox")
    c.header('x-frame-options', 'SAMEORIGIN')
    return
  }
  const policy = c.res.headers.get('content-security-policy')
  const extra: { script?: string; connect?: string }[] = c.get('settings') ? active(c.get('settings')).flatMap((p) => (p.csp ? [p.csp] : [])) : []
  if (c.get('human')) extra.push({ script: TURNSTILE })
  if (policy && extra.length) c.header('content-security-policy', `${policy}; script-src 'self' ${extra.map((x) => x.script ?? '').join(' ')}; connect-src 'self' ${extra.map((x) => x.connect ?? '').join(' ')}${c.get('human') ? `; frame-src ${TURNSTILE}` : ''}`)
})
app.use((c, next) => {
  // The editorial office is in English
  if (/^\/(editor|guest|setup)(\/|$)/.test(c.req.path)) return next()
  const asked = c.req.query('lang') ?? ''
  const known = (v: string): v is Lang => Object.hasOwn(LANGS, v)
  if (known(asked)) setCookie(c, 'lang', asked, { path: '/', maxAge: 31_536_000, sameSite: 'Lax', secure: new URL(c.req.url).protocol === 'https:' })
  const saved = getCookie(c, 'lang') ?? ''
  return withLang(known(asked) ? asked : known(saved) ? saved : 'en', next)
})
app.use(secureHeaders({
  strictTransportSecurity: 'max-age=15552000',
  contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrcAttr: ["'unsafe-inline'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"] },
  xFrameOptions: 'DENY', referrerPolicy: 'strict-origin-when-cross-origin',
}))
// The practice journal runs on its own database. Only editors who are signed in to the real one can be there
app.use(async (c, next) => {
  const role = getCookie(c, 'practice') ?? ''
  if (role) {
    const person = isRole(role) && c.env.PRACTICE ? await currentUser(c) : null
    if (person && isEditor(person)) {
      c.set('practice', { role, real: c.env })
      c.env = practiceEnv(c.env)
    } else deleteCookie(c, 'practice', { path: '/', secure: new URL(c.req.url).protocol === 'https:' })
  }
  await next()
})
app.use(async (c, next) => {
  const [settings, pages, ...front] = await c.env.DB.batch<{ key: string; value: string } & PageLink>([c.env.DB.prepare('SELECT key, value FROM settings'), c.env.DB.prepare('SELECT slug, title, title_ur FROM pages WHERE published = 1 ORDER BY position'), ...frontQueries(c)])
  c.set('settings', Object.fromEntries(settings!.results.map((r) => [r.key, r.value])) as Settings)
  c.set('pages', pages!.results)
  const role = c.get('practice')?.role
  c.set('user', role ? await one<User>(c.env.DB, 'SELECT * FROM users WHERE email = ? AND disabled = 0', addressOf(role)) : await currentUser(c))
  c.set('front', frontOf(c, c.get('settings'), front))
  if (role && REAL_ONLY.test(c.req.path)) throw new UserError('This is not part of the practice journal. Leave it first.', 409)
  await next()
  await record(c)
  if (c.res.status === 200 && c.res.headers.get('content-type')?.startsWith('text/html') && isVisit(c)) c.executionCtx.waitUntil(countVisit(c))
  if (c.res.status === 200 && mayKeep(c)) c.header('x-offline', '1')
  // Pages differ by who is signed in; files and feeds set their own rule
  if (role) c.header('cache-control', 'private, no-store')
  else if (!c.res.headers.has('cache-control')) c.header('cache-control', 'private, no-cache')
  if (c.get('settings').launched !== '1') c.header('x-robots-tag', 'noindex')
  // Practice mail is never sent, and practice files are never backed up
  if (role) c.executionCtx.waitUntil(publishDue(c).catch((e) => console.error(e)))
  else c.executionCtx.waitUntil(background(c, c.req.method === 'POST' && c.res.status < 400 && !c.req.path.startsWith('/drafts/')))
})
// OAI-PMH harvesters post from other sites and change nothing. Mail programs post to leave the list of readers, with the secret in their link
const guard = csrf()
app.use((c, next) => (c.req.path === '/oai' || c.req.path === '/alerts/stop' ? next() : guard(c, next)))
app.use(bodyLimit({ maxSize: 4 * 1024 * 1024, onError: () => { throw new UserError('The upload is too large. Files can be up to 1 MB.', 413) } }))

app.route('/', publicRoutes)
app.route('/', feeds)
app.route('/', account)
app.route('/', google)
app.route('/', twostep)
app.route('/', drafts)
app.route('/', workspace)
app.route('/', dashboard)
app.route('/', production)
app.route('/', practice)
app.route('/', everyday)
app.route('/', issues)
app.route('/', guests)
app.route('/', alerts)
app.route('/', editor)
app.route('/', office)
app.route('/', stages)
app.route('/', indexing)
app.route('/', identifiers)
app.route('/', publisher)
app.route('/', certificates)
app.route('/', logos)
app.route('/', reviewTools)
app.route('/', log)
app.route('/', integrity)
// A plugin's pages exist only while it is on
for (const p of PLUGINS) for (const r of p.routes?.routes ?? []) app.on(r.method, r.path, (c, next) => (active(c.get('settings')).includes(p) ? r.handler(c, next) : next()))

const problem = (c: C, message: string, status: 400 | 403 | 404 | 409 | 413 | 429 | 500 | 503) => {
  if (c.req.header('x-form')) return c.json({ error: t(message) }, status)
  // Settings are missing when the database itself failed
  if (!c.get('settings')) return c.text(message, status)
  return c.html(<Page c={c} title={t('Something went wrong')}><div class="panel narrow"><h1>{status === 404 ? t('Not found') : t('Something went wrong')}</h1><p>{t(message)}</p><p><a href="/">{t('Go to the homepage')}</a></p></div></Page>, status)
}
app.notFound((c) => problem(c, 'This page was not found.', 404))
app.onError((e, c) => {
  if (e instanceof UserError) return problem(c, e.message, e.status)
  if (e instanceof HTTPException) return problem(c, 'This request was refused. Please reload the page and try again.', e.status === 403 ? 403 : 400)
  console.error(e)
  return problem(c, 'The site had a problem. Please try again in a few minutes.', 500)
})

/**
 * Email, plugin queues and daily work, done after the answer is sent. There is no scheduler:
 * any visit starts what is due. Changing the saved time claims the work, so two visits cannot both do it.
 */
const background = async (c: C, urgent: boolean) => {
  const env = c.env
  const settings = c.get('settings')
  const claim = async (key: string, before: string, value: string) =>
    (settings[key] ?? '') < before && (await run(env.DB, 'UPDATE settings SET value = ? WHERE key = ? AND value < ?', value, key, before)) === 1
  const time = now()
  try {
    if ((settings.daily_retry ?? '') <= time && await claim('last_daily', time.slice(0, 10), time.slice(0, 10))) {
      // What failed is tried again an hour later, not on the next day
      if (!(await daily(env))) await env.DB.batch(([['last_daily', settings.last_daily ?? ''], ['daily_retry', inDays(1 / 24)]] as const).map(([key, value]) => env.DB.prepare('UPDATE settings SET value = ? WHERE key = ?').bind(value, key)))
    }
    // On a visit of its own, because one visit may use only a little processor time
    else if (await claim('last_data', time.slice(0, 10), time.slice(0, 10))) return await backupData(env)
    if (!(await claim('last_queue', new Date(Date.now() - 5 * 60_000).toISOString(), time)) && !urgent) return
  } catch (e) { return console.error(e) }
  for (const work of [() => publishDue(c), () => sendAlerts(env, origin(c)), () => deliver(env), () => backup(env), ...active(settings).map((p) => () => p.tick?.(env, settings))]) {
    try { await work() } catch (e) { console.error(e) }
  }
}

export default { fetch: app.fetch } satisfies ExportedHandler<Env>
