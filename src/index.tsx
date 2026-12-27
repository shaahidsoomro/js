import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { type App, type C, type Env, type Settings, UserError } from './types'
import { currentUser } from './lib/auth'
import { deliver } from './lib/mail'
import { account } from './routes/account'
import { editor } from './routes/editor'
import { feeds } from './routes/feeds'
import { publicRoutes } from './routes/public'
import { workspace } from './routes/workspace'
import { daily } from './daily'
import { Page } from './views/ui'

const app = new Hono<App>()

app.use(async (c, next) => {
  await next()
  // Browsers show a PDF in a built-in viewer, which a page policy can block
  if (c.res.headers.get('content-type') === 'application/pdf') c.res.headers.delete('content-security-policy')
})
app.use(secureHeaders({
  strictTransportSecurity: 'max-age=15552000',
  contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrcAttr: ["'unsafe-inline'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"] },
  xFrameOptions: 'DENY', referrerPolicy: 'strict-origin-when-cross-origin',
}))
app.use(async (c, next) => {
  const [settings, pages] = await c.env.DB.batch<{ key: string; value: string; slug: string; title: string }>([c.env.DB.prepare('SELECT key, value FROM settings'), c.env.DB.prepare('SELECT slug, title FROM pages WHERE published = 1 ORDER BY position')])
  c.set('settings', Object.fromEntries(settings!.results.map((r) => [r.key, r.value])) as Settings)
  c.set('pages', pages!.results)
  c.set('user', await currentUser(c))
  await next()
  // Pages differ by who is signed in; files and feeds set their own rule
  if (!c.res.headers.has('cache-control')) c.header('cache-control', 'private, no-cache')
  if (c.get('settings').launched !== '1') c.header('x-robots-tag', 'noindex')
  if (c.req.method === 'POST' && c.res.status < 400) c.executionCtx.waitUntil(deliver(c.env))
})
// OAI-PMH harvesters post from other sites and change nothing
const guard = csrf()
app.use((c, next) => (c.req.path === '/oai' ? next() : guard(c, next)))
app.use(bodyLimit({ maxSize: 22 * 1024 * 1024, onError: () => { throw new UserError('The upload is too large. Files can be up to 20 MB.', 413) } }))

app.route('/', publicRoutes)
app.route('/', feeds)
app.route('/', account)
app.route('/', workspace)
app.route('/', editor)

const problem = (c: C, message: string, status: 400 | 403 | 404 | 409 | 413 | 429 | 500) => {
  if (c.req.header('x-form')) return c.json({ error: message }, status)
  // Settings are missing when the database itself failed
  if (!c.get('settings')) return c.text(message, status)
  return c.html(<Page c={c} title="Something went wrong"><div class="panel narrow"><h1>{status === 404 ? 'Not found' : 'Something went wrong'}</h1><p>{message}</p><p><a href="/">Go to the homepage</a></p></div></Page>, status)
}
app.notFound((c) => problem(c, 'This page was not found.', 404))
app.onError((e, c) => {
  if (e instanceof UserError) return problem(c, e.message, e.status)
  if (e instanceof HTTPException) return problem(c, 'This request was refused. Please reload the page and try again.', e.status === 403 ? 403 : 400)
  console.error(e)
  return problem(c, 'The site had a problem. Please try again in a few minutes.', 500)
})

export default {
  fetch: app.fetch,
  async scheduled(event, env) {
    if (event.cron === '17 3 * * *') await daily(env)
    await deliver(env)
  },
} satisfies ExportedHandler<Env>
