// The practice journal: a copy of the whole site on a database of its own, where nothing is real
import { Hono } from 'hono'
import { deleteCookie, setCookie } from 'hono/cookie'
import { type App, type C, UserError } from '../types'
import { editorOnly } from '../lib/auth'
import { all } from '../lib/db'
import { readForm } from '../lib/form'
import { wordings } from '../lib/mail'
import { compose, isMessage } from '../lib/messages'
import { addressOf, fillPractice, isFilled, isRole, type Role } from '../lib/practice'
import { Office } from '../views/office'
import { Page } from '../views/ui'

export const practice = new Hono<App>()
practice.use('/editor/practice', editorOnly)
practice.use('/editor/practice/*', editorOnly)

const secure = (c: C) => new URL(c.req.url).protocol === 'https:'
const play = (c: C, role: Role) => {
  setCookie(c, 'practice', role, { path: '/', httpOnly: true, sameSite: 'Lax', secure: secure(c) })
  return c.redirect(role === 'editor' ? '/editor' : '/dashboard', 303)
}
const outside = (c: C) => { if (c.get('practice')) throw new UserError('You are in the practice journal already.', 409); if (!c.env.PRACTICE) throw new UserError('The practice journal is not set up. The README explains how.', 503) }

practice.get('/editor/practice', async (c) => {
  if (c.get('practice')) return c.redirect('/editor')
  const ready = !!c.env.PRACTICE && await isFilled(c.env)
  return c.html(<Office c={c} title="Practice journal"><div class="page-head"><h1>Practice journal</h1></div><section class="panel prose">
    <p>A complete sample journal to try things out: submissions at every stage, reviews, an issue that waits to be published, pages and settings.</p>
    <ul><li>It has a database of its own. Nothing you do there can touch the real journal, and readers never see it.</li><li>No email leaves it. You can read what would have been sent.</li><li>You can play the editor, an author, a reviewer or a copyeditor, and change at any time.</li><li>All editors share it, and a new start brings back the samples for everyone.</li></ul>
    <form method="post" action="/editor/practice/open" class="row"><button class="button">Open the practice journal</button>{ready && <button class="button quiet" name="fresh" value="1">Start again with new samples</button>}</form></section></Office>)
})
practice.post('/editor/practice/open', async (c) => {
  outside(c)
  if ((await readForm(c)).fresh === '1' || !(await isFilled(c.env))) await fillPractice(c.env)
  return play(c, 'editor')
})
practice.post('/practice/as', async (c) => {
  const { role } = await readForm(c)
  if (!c.get('practice') || typeof role !== 'string' || !isRole(role)) throw new UserError('Page not found.', 404)
  return play(c, role)
})
practice.post('/practice/leave', (c) => {
  deleteCookie(c, 'practice', { path: '/', secure: secure(c) })
  return c.redirect('/editor/practice', 303)
})
/** What the practice journal would have sent. */
practice.get('/practice/mail', async (c) => {
  if (!c.get('practice')) throw new UserError('This page was not found.', 404)
  const [items, wording] = await Promise.all([all<{ recipient: string; template: string; subject: string; body: string }>(c.env.DB, 'SELECT recipient, template, subject, body FROM outbox ORDER BY id DESC LIMIT 30'), wordings(c.env.DB)])
  const to = (address: string) => (address === addressOf('editor') ? 'you, as the editor' : address)
  return c.html(<Page c={c} title="Practice emails"><div class="page-head"><div><h1>Practice emails</h1><p class="muted">These would have been sent by the real journal. Here they go nowhere.</p></div></div>
    <div class="panel">{items.length ? <ul class="entries bare">{items.map((m) => <li><details><summary><strong>{m.subject}</strong> <span class="muted">to {to(m.recipient)}</span></summary><p class="keep prose">{isMessage(m.template) && m.body ? compose(wording(m.template), JSON.parse(m.body), c.get('settings')).text : 'Sent as part of a summary.'}</p></details></li>)}</ul> : <p class="muted">Nothing yet. Invite a reviewer or record a decision, then look here again.</p>}</div></Page>)
})
