// Pages of the editorial office that are not about one submission: letters, and setup and health
import { Hono } from 'hono'
import { type App, type C, UserError } from '../types'
import { adminOnly, editorOnly } from '../lib/auth'
import { all, now, one, run } from '../lib/db'
import { inspect } from '../lib/checks'
import { id, readForm, text } from '../lib/form'
import { mailbox } from '../lib/gmail'
import { Field } from '../views/ui'
import { Office } from '../views/office'

export const office = new Hono<App>()
for (const p of ['/editor/letters', '/editor/letters/*']) office.use(p, editorOnly)
for (const p of ['/editor/health', '/editor/health/*']) office.use(p, adminOnly)

// ---------- Letters ----------
export interface Letter { id: number; name: string; decision: 'accept' | 'revisions' | 'decline'; body: string }
export const DECISIONS = { accept: 'Accept', revisions: 'Request revisions', decline: 'Decline' } as const
export const letters = (db: D1Database) => all<Letter>(db, "SELECT * FROM letters ORDER BY decision = 'decline', decision = 'revisions', id")
const letterOf = async (c: C) => {
  if (c.req.param('id') === 'new') return null
  const l = await one<Letter>(c.env.DB, 'SELECT * FROM letters WHERE id = ?', id(c))
  if (!l) throw new UserError('This letter was not found.', 404)
  return l
}
office.get('/editor/letters', async (c) => c.html(<Office c={c} title="Letters"><div class="page-head"><div><h1>Letters</h1><p class="muted">Starting points for a decision. On a submission, choose one and complete it before you send it. All editors share them.</p></div><a class="button" href="/editor/letters/new">New letter</a></div>
  <div class="panel"><ul class="entries bare">{(await letters(c.env.DB)).map((l) => <li><h3><a class="title-link" href={`/editor/letters/${l.id}`}>{l.name}</a></h3><p class="muted">{DECISIONS[l.decision]}</p></li>)}</ul></div></Office>))
office.get('/editor/letters/:id', async (c) => {
  const l = await letterOf(c)
  return c.html(<Office c={c} title={l?.name ?? 'New letter'}><nav class="crumbs" aria-label="Breadcrumb"><a href="/editor/letters">Letters</a></nav><div class="page-head"><h1>{l?.name ?? 'New letter'}</h1></div>
    <form method="post" class="panel fields"><Field label="Name" name="name" value={l?.name} max={100} hint="Only editors see it." /><Field label="Decision" name="decision" value={l?.decision} options={Object.entries(DECISIONS)} />
      <Field label="Text" name="body" value={l?.body} rows={16} max={10000} hint="The email adds the greeting and the decision. {title}, {journal} and {acronym} are filled in. Put [[ ]] around anything the editor must complete: a letter cannot be sent while they are there." /><div><button class="button">Save</button></div></form>
    {l && <form method="post" action={`/editor/letters/${l.id}/delete`} class="panel" data-confirm="Delete this letter? Decisions already sent stay as they are."><button class="button danger">Delete</button></form>}</Office>)
})
office.post('/editor/letters/:id', async (c) => {
  const l = await letterOf(c)
  const f = await readForm(c)
  const decision = text(f, 'decision', 'Decision')
  if (!Object.hasOwn(DECISIONS, decision)) throw new UserError('Please choose a decision.')
  const v = [text(f, 'name', 'Name', { max: 100 }), decision, text(f, 'body', 'Text', { max: 10000 })] as const
  if (l) await run(c.env.DB, 'UPDATE letters SET name = ?, decision = ?, body = ? WHERE id = ?', ...v, l.id)
  else await run(c.env.DB, 'INSERT INTO letters (name, decision, body) VALUES (?, ?, ?)', ...v)
  return c.redirect('/editor/letters?ok=saved', 303)
})
office.post('/editor/letters/:id/delete', async (c) => { await run(c.env.DB, 'DELETE FROM letters WHERE id = ?', id(c)); return c.redirect('/editor/letters?ok=saved', 303) })

// ---------- Setup and health ----------
const LIGHT = { good: 'Good', act: 'Look at this', bad: 'Needs fixing' }
office.get('/editor/health', async (c) => {
  const { steps, health } = await inspect(c.env, c.get('settings'), await mailbox(c.env))
  const needed = steps.filter((x) => !x.optional)
  const done = needed.filter((x) => x.done).length
  return c.html(<Office c={c} title="Setup and health"><div class="page-head"><h1>Setup and health</h1></div>
    <section class="panel"><h2>Health</h2><ul class="lights bare">{health.map((h) => <li><span class={`status ${h.state}`}>{LIGHT[h.state]}</span><div><h3>{h.name}</h3><p>{h.text}</p></div>{h.link && <a class="button quiet small" href={h.link}>{h.action}<span class="sr">: {h.name}</span></a>}</li>)}</ul></section>
    <section class="panel"><h2>Setup</h2><p id="progress">{done} of {needed.length} needed steps are done.</p><progress value={done} max={needed.length} aria-labelledby="progress"></progress>
      <ul class="lights bare">{[...steps].sort((a, b) => Number(a.done) - Number(b.done)).map((x) => <li><span class={`status ${x.done ? 'good' : x.optional ? '' : 'act'}`}>{x.done ? 'Done' : x.optional ? 'Optional' : 'To do'}</span><div><h3>{x.name}</h3><p>{x.why}</p></div>
        <div class="row">{!x.done && <a class="button quiet small" href={x.link}>{x.action}<span class="sr">: {x.name}</span></a>}{x.confirm && <form method="post" action={`/editor/health/${x.confirm}`}><button class={`button small ${x.done ? 'quiet' : ''}`} name="done" value={x.done ? '' : '1'}>{x.done ? 'Not done after all' : 'Mark as done'}<span class="sr">: {x.name}</span></button></form>}</div></li>)}</ul></section></Office>)
})
office.post('/editor/health/:step', async (c) => {
  const step = c.req.param('step')
  if (step !== 'policies' && step !== 'urdu') throw new UserError('Page not found.', 404)
  await run(c.env.DB, 'UPDATE settings SET value = ? WHERE key = ?', (await readForm(c)).done === '1' ? now() : '', `checked_${step}`)
  return c.redirect('/editor/health?ok=saved', 303)
})
