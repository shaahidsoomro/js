// The activity log, for administrators: what was done, by whom and when. It can be downloaded for an audit.
import { Hono } from 'hono'
import { type App, type C, UserError } from '../types'
import { adminOnly, me } from '../lib/auth'
import { all, one } from '../lib/db'
import { fromPakistan, inPakistan } from '../lib/text'
import { sees } from './integrity'
import { Office } from '../views/office'
import { Field } from '../views/ui'

export const log = new Hono<App>()
for (const p of ['/editor/log', '/editor/log/*']) log.use(p, adminOnly)
const PAGE = 100
const PART = 2000
const MOST = 20_000
interface Entry { at: string; who: string; paper: number | null; title: string | null; action: string }

/** Both sources as one list. Entries about papers that the reader wrote are left out, because they name the reviewers, and so are integrity cases that are kept from them. */
const LIST = `SELECT * FROM (
  SELECT e.created_at AS at, COALESCE(u.given_name || ' ' || u.family_name, 'The site itself') AS who, e.user_id AS user, e.submission_id AS paper, s.title AS title, e.action AS action, e.id AS n FROM events e JOIN submissions s ON s.id = e.submission_id LEFT JOIN users u ON u.id = e.user_id
    WHERE s.submitter_id <> ?1 AND NOT EXISTS (SELECT 1 FROM authors x WHERE x.submission_id = s.id AND x.email = ?2)
  UNION ALL SELECT a.created_at, a.name, a.user_id, NULL, NULL, a.action, a.id FROM audit a
    WHERE a.action NOT LIKE 'Integrity case %' OR EXISTS (SELECT 1 FROM cases k WHERE k.id = CAST(substr(a.action, 16) AS INTEGER) AND ${sees('?1', '1')}))
  WHERE at >= ?3 AND at < ?4 AND (?5 = '' OR instr(lower(who), lower(?5))) AND (?6 = 0 OR paper = ?6)`
function asked(c: C) {
  const [from, to, who, paper] = ['from', 'to', 'who', 'paper'].map((k) => (c.req.query(k) ?? '').trim().slice(0, 100)) as [string, string, string, string]
  const start = from ? fromPakistan(from, '00:00') : '0000'
  const last = to ? fromPakistan(to, '00:00') : null
  if (start === null || (to && !last) || (paper && !/^\d{1,9}$/.test(paper))) throw new UserError('Please check the dates and the submission number.')
  const end = last ? new Date(new Date(last).getTime() + 86_400_000).toISOString() : '9999'
  const u = me(c)
  return { from, to, who, paper, values: [u.id, u.email, start, end, who, Number(paper) || 0] as const }
}
const timeOf = (at: string) => { const p = inPakistan(new Date(at)); return `${p.date} ${p.time}` }

log.get('/editor/log', async (c) => {
  const a = asked(c)
  const page = Math.min(Math.max(Number(c.req.query('page')) || 1, 1), 1000)
  const [rows, total] = await Promise.all([all<Entry>(c.env.DB, `${LIST} ORDER BY at DESC, n DESC LIMIT ?7 OFFSET ?8`, ...a.values, PAGE, (page - 1) * PAGE), one<{ n: number }>(c.env.DB, `SELECT COUNT(*) AS n FROM (${LIST})`, ...a.values)])
  const query = (more: Record<string, string>) => new URLSearchParams(Object.entries({ from: a.from, to: a.to, who: a.who, paper: a.paper, ...more }).filter(([, v]) => v)).toString()
  const n = total!.n
  return c.html(<Office c={c} title="Activity log"><div class="page-head"><div><h1>Activity log</h1><p class="muted">Every step and decision of each submission, and every change made in the office. Nobody can change or delete an entry here. Entries about papers that you wrote, and about integrity cases that you may not see, are left out.</p></div><a class="button" href={`/editor/log/export?${query({})}`}>Download as CSV</a></div>
    <form class="panel fields" role="search"><div class="pair"><Field label="From" name="from" type="date" value={a.from} optional /><Field label="To" name="to" type="date" value={a.to} optional /></div><div class="pair"><Field label="Person" name="who" value={a.who} max={100} optional /><Field label="Submission number" name="paper" value={a.paper} max={9} optional /></div><div><button class="button">Show</button></div></form>
    <section class="panel"><p role="status">{n} {n === 1 ? 'entry' : 'entries'}</p>{rows.length > 0 && <div class="scroll" tabindex={0} role="region" aria-label="Entries"><table><thead><tr><th scope="col">Time in Pakistan</th><th scope="col">Person</th><th scope="col">Action</th><th scope="col">Submission</th></tr></thead><tbody>
      {rows.map((r) => <tr><td class="mono">{timeOf(r.at)}</td><td dir="auto">{r.who}</td><td dir="auto">{r.action}</td><td>{r.paper && <a href={`/editor/submissions/${r.paper}`} dir="auto">{r.paper}: {r.title}</a>}</td></tr>)}</tbody></table></div>}
      <div class="row space">{page > 1 && <a class="button quiet" href={`/editor/log?${query({ page: String(page - 1) })}`}>Newer</a>}{n > page * PAGE && <a class="button quiet" href={`/editor/log?${query({ page: String(page + 1) })}`}>Older</a>}</div></section>
    <p class="muted">What people read is not recorded, nor are sign-ins or changes to one’s own profile. The part about settings, people and issues began on 28 December 2026. When a deleted submission leaves the trash for good, its own entries go with it, and the deletion stays in this list.</p></Office>)
})

/** One field for a spreadsheet. A leading sign that would start a formula is made harmless. The database does this, which spares processor time. */
const cell = (x: string) => `'"' || CASE WHEN substr(${x}, 1, 1) IN ('=', '+', '-', '@', char(9), char(13)) THEN '''' ELSE '' END || replace(${x}, '"', '""') || '"'`
log.get('/editor/log/export', async (c) => {
  const a = asked(c)
  const db = c.env.DB
  c.set('audit', 'Activity log downloaded')
  const select = `SELECT ${[`at`, `who`, `COALESCE(paper, '')`, `COALESCE(title, '')`, `action`].map(cell).join(` || ',' || `)} AS line FROM (${LIST} ORDER BY at, n LIMIT ?7 OFFSET ?8)`
  const { readable, writable } = new TransformStream<Uint8Array>()
  const out = writable.getWriter()
  const write = (v: string) => out.write(new TextEncoder().encode(v))
  c.executionCtx.waitUntil((async () => {
    try {
      // The mark in front lets Excel read Urdu names
      await write('\uFEFF"Time (UTC)","Person","Submission","Title","Action"\r\n')
      for (let from = 0; from < MOST; from += PART) {
        const rows = await all<{ line: string }>(db, select, ...a.values, PART, from)
        if (rows.length) await write(`${rows.map((r) => r.line).join('\r\n')}\r\n`)
        if (rows.length < PART) break
        if (from + PART >= MOST) await write(`"","","","","Only the first ${MOST} entries are in this file. Choose a shorter time for the rest."\r\n`)
      }
      await out.close()
    } catch (e) { console.error(e); await out.abort(e) }
  })())
  return new Response(readable, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="activity-log-${inPakistan(new Date()).date}.csv"`, 'cache-control': 'private, no-store' } })
})
