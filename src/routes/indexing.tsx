// Indexing: readiness scorecards and the DOAJ file. Checks: duplicates and references of one submission.
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type Submission, UserError } from '../types'
import { handled, origin } from '../lib/access'
import { editorOnly, me } from '../lib/auth'
import { articles, issueName, logEvent, now, one, publishedIssues } from '../lib/db'
import { doaj } from '../lib/exports'
import { type Lookup, lookedUp, LookupError, lookUp, references, similar } from '../lib/integrity'
import { known, makePack, missingIn, PACK_NAMES, PACKS } from '../lib/packs'
import { readiness, RULES_READ } from '../lib/readiness'
import { Field, StatusTag, When } from '../views/ui'
import { Office } from '../views/office'

export const indexing = new Hono<App>()
for (const p of ['/editor/indexing', '/editor/indexing/*', '/editor/submissions/:id/lookup']) indexing.use(p, editorOnly)

const STATE = { yes: ['good', 'Met'], no: ['bad', 'Not met'], ask: ['', 'Check yourself'] } as const
indexing.get('/editor/indexing', async (c) => {
  const s = c.get('settings')
  const [{ cards, gaps }, issues, facts] = await Promise.all([readiness(c.env.DB, s), publishedIssues(c.env.DB), known(c.env.DB, s, origin(c))])
  return c.html(<Office c={c} title="Indexing"><div class="page-head"><div><h1>Indexing</h1><p class="muted">How ready the journal is for each index, from what this site can see. The rules were read at their sources on {RULES_READ}; read them again before you apply. The indexes make their own decisions.</p></div></div>
    {cards.map((card) => {
      const checked = card.criteria.filter((x) => x.state !== 'ask')
      const met = checked.filter((x) => x.state === 'yes').length
      return <section class="panel"><h2>{card.name}</h2><p>{card.summary} <a href={card.source}>Read the rules</a></p><p id={`p-${card.id}`}>{met} of {checked.length} checks are met.</p><progress value={met} max={checked.length} aria-labelledby={`p-${card.id}`}></progress>
        <details open={met < checked.length && card.id === 'doaj'}><summary>See the checks<span class="sr">: {card.name}</span></summary><ul class="lights bare">{[...card.criteria].sort((a, b) => ['no', 'ask', 'yes'].indexOf(a.state) - ['no', 'ask', 'yes'].indexOf(b.state)).map((x) => <li><span class={`status ${STATE[x.state][0]}`}>{STATE[x.state][1]}</span><div><h3>{x.name}</h3><p>{x.text}</p></div></li>)}</ul></details></section>
    })}
    <section class="panel"><h2>Application packs</h2><p>Each pack holds the steps, the answers and the tables for one application. What only you can answer is asked once and used in all of them.</p><ul class="entries bare">{PACKS.map((p) => { const left = missingIn(makePack(p, facts)); return <li class="row"><span><a class="title-link" href={`/editor/indexing/packs/${p}`}>{PACK_NAMES[p]}</a></span><span class={`status ${left ? 'act' : 'good'}`}>{left ? `${left} ${left === 1 ? 'answer' : 'answers'} missing` : 'Complete'}</span></li> })}</ul></section>
    <section class="panel"><h2>DOIs and PDFs</h2><div class="row"><a class="button" href="/editor/indexing/dois">DOIs of all articles</a><a class="button quiet" href="/editor/indexing/pdfs">Checks of the PDFs</a></div></section>
    <section class="panel"><h2>File for DOAJ</h2>{!issues.length ? <p class="muted">There are no published articles yet.</p> : !(s.issn_online || s.issn_print) ? <p class="muted">DOAJ needs an ISSN. Enter it in Settings first.</p>
      : <form method="get" action="/editor/indexing/doaj.xml" class="fields" data-plain="true"><Field label="Articles" name="issue" options={[['all', 'All published articles'], ...issues.map((i) => [i.id, issueName(i)] as const)]} hint="Upload the file on doaj.org, in the publisher area, under “Upload article XML”. An article sent again replaces the earlier record." /><div><button class="button">Download</button></div></form>}</section>
    <section class="panel"><h2>Gaps in article details</h2><p class="muted">In the latest six issues. Complete records are easier to find and cite. Each article page also offers its record as JATS XML, the format archives and indexes use.</p>{gaps.length ? <ul class="entries bare">{gaps.map((g) => <li><a href={`/editor/submissions/${g.article.id}`}>{g.article.title}</a><p class="muted">Missing: {g.missing.join(', ')}</p></li>)}</ul> : <p>Nothing is missing.</p>}</section></Office>)
})

indexing.get('/editor/indexing/doaj.xml', async (c) => {
  const s = c.get('settings')
  if (!s.issn_online && !s.issn_print) throw new UserError('DOAJ needs an ISSN. Enter it in Settings first.')
  const chosen = c.req.query('issue') ?? 'all'
  const issue = chosen === 'all' ? '' : chosen
  if (issue && !/^\d{1,9}$/.test(issue)) throw new UserError('This issue was not found.', 404)
  const items = await articles(c.env.DB, issue ? 'i.id = ?' : '1', issue ? [Number(issue)] : [], 'ORDER BY s.id DESC LIMIT 1000')
  if (!items.length) throw new UserError('There are no published articles to export.', 404)
  return c.body(doaj(items, s, origin(c)), 200, { 'content-type': 'application/xml; charset=utf-8', 'content-disposition': `attachment; filename="doaj${issue && `-issue-${issue}`}.xml"`, 'cache-control': 'private, no-store' })
})

indexing.post('/editor/submissions/:id/lookup', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  // One minute between lookups of one submission, so that nobody floods Crossref by pressing twice
  if (await one(db, "SELECT 1 FROM lookups WHERE submission_id = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')", s.id)) throw new UserError('This was checked less than a minute ago.', 429)
  let result: Lookup
  try { result = await lookUp(s) } catch (e) { if (e instanceof LookupError) throw new UserError(e.message, 503); throw e }
  await db.batch([db.prepare('INSERT INTO lookups (submission_id, result, created_at) VALUES (?, ?, ?) ON CONFLICT (submission_id) DO UPDATE SET result = excluded.result, created_at = excluded.created_at').bind(s.id, JSON.stringify(result), now()), logEvent(db, s.id, me(c).id, 'Title and references checked with Crossref')])
  return c.redirect(`/editor/submissions/${s.id}?ok=lookedup#checks`, 303)
})

export async function checksOf(db: D1Database, s: Submission) {
  const [alike, saved] = await Promise.all([similar(db, s), one<{ result: string; created_at: string }>(db, 'SELECT result, created_at FROM lookups WHERE submission_id = ?', s.id)])
  return { s, alike, refs: references(s.refs), lookup: saved && { ...(JSON.parse(saved.result) as Lookup), at: saved.created_at } }
}
export const Checks: FC<Awaited<ReturnType<typeof checksOf>>> = ({ s, alike, refs, lookup }) => {
  const marked = refs.map((r) => ({ ...r, problems: [...r.problems, ...(lookup?.dois[r.doi] ? [lookup.dois[r.doi]!] : [])] })).filter((r) => r.problems.length)
  const withDoi = refs.filter((r) => r.doi).length
  return <section class="panel" id="checks"><h2>Checks</h2><p class="muted">Hints for the editor, not proof. Neither authors nor reviewers see them.</p>
    <h3>Already sent to this journal</h3>{alike.length ? <ul class="entries bare">{alike.map((o) => <li><a href={`/editor/submissions/${o.id}`}>{o.title}</a> <StatusTag status={o.status} /><p>Submission {o.id}: {o.why.join(', ')}.</p></li>)}</ul> : <p>No similar submission was found.</p>}
    {lookup && <><h3>Already published elsewhere</h3>{lookup.elsewhere.length ? <ul class="entries bare">{lookup.elsewhere.map((w) => <li><a href={`https://doi.org/${encodeURI(w.doi)}`} rel="noopener noreferrer">{w.title}</a><p>{w.where}</p></li>)}</ul> : <p>Crossref knows no work with a similar title. Not every journal is in Crossref.</p>}</>}
    <h3>References</h3><p>{refs.length ? `${refs.length} ${refs.length === 1 ? 'reference' : 'references'}, ${withDoi} with a DOI.` : 'The reference list on the form is empty. Look in the manuscript.'}{lookup ? ` ${lookup.checked} ${lookup.checked === 1 ? 'DOI was' : 'DOIs were'} looked up${lookup.left > 0 ? `, ${lookup.left} could not be` : ''}.` : ''}</p>
    {marked.length > 0 ? <ul class="entries bare">{marked.map((r) => <li><strong>{r.n}. {r.problems.join(' ')}</strong><p dir="auto">{r.text.length > 300 ? `${r.text.slice(0, 300)}…` : r.text}</p></li>)}</ul> : refs.length > 0 && <p>{lookup ? 'No problems were found.' : 'No problems were found in the list itself.'}</p>}
    {lookup && lookup.of !== lookedUp(s) && <p class="warning">The title or the references have changed since the last lookup.</p>}
    <form method="post" action={`/editor/submissions/${s.id}/lookup`} class="fields space"><p class="muted">{lookup ? <>Last looked up on <When at={lookup.at} />. </> : ''}Crossref can show whether this title was already published, and whether cited works exist or were retracted. Only the title and the DOIs are sent, never names or files. It can take half a minute.</p><div><button class="button quiet">{lookup ? 'Look up again' : 'Look up with Crossref'}</button></div></form></section>
}
