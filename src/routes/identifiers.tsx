// ISSN, DOIs, application packs and the check of final PDFs.
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type Article, type C, type Issue, UserError } from '../types'
import { handled, origin } from '../lib/access'
import { editorOnly } from '../lib/auth'
import { coverLink } from '../lib/covers'
import { all, articles, authorsOf, issueName, now, one, reindex, run } from '../lib/db'
import { checkDois, DOI_BATCH, type DoiState } from '../lib/doi'
import { readForm, text } from '../lib/form'
import { askPortal, type IssnResult, PortalError, portal } from '../lib/issn'
import { csvRow, FACTS, type Fact, known, makePack, missingIn, PACKS, type PackId, packText } from '../lib/packs'
import { aboutOf, comparePdf, type Finding, readFacts } from '../lib/pdfcheck'
import { day, fill } from '../lib/text'
import { active } from '../plugins'
import { assign, crossref, doiFor, Refusal } from '../plugins/crossref'
import { Field, names, When } from '../views/ui'
import { Office } from '../views/office'

export const identifiers = new Hono<App>()
for (const p of ['/editor/indexing', '/editor/indexing/*', '/editor/submissions/:id/pdf-check']) identifiers.use(p, editorOnly)
const LIGHT = { good: ['good', 'Good'], act: ['act', 'Look at this'], bad: ['bad', 'Needs fixing'] } as const
const Crumbs: FC = () => <nav class="crumbs" aria-label="Breadcrumb"><a href="/editor/indexing">Indexing</a></nav>

// ---------- Application packs ----------
const packOf = async (c: C) => {
  const id = c.req.param('pack') as PackId
  if (!PACKS.includes(id)) throw new UserError('This pack was not found.', 404)
  return makePack(id, await known(c.env.DB, c.get('settings'), origin(c)))
}
identifiers.get('/editor/indexing/packs/:pack', async (c) => {
  const p = await packOf(c)
  const s = c.get('settings')
  const left = missingIn(p)
  const mine = p.items.filter((i) => i.fact)
  const facts = [...new Map(mine.map((i) => [i.fact!, i])).values()]
  const portalAnswers = p.id === 'issn' ? await all<{ issn: string; result: string; checked_at: string }>(c.env.DB, 'SELECT * FROM issn_checks WHERE issn IN (?, ?)', s.issn_online ?? '', s.issn_print ?? '') : []
  return c.html(<Office c={c} title={`${p.name}: application pack`}><Crumbs /><div class="page-head"><div><h1>{p.name}: application pack</h1><p class="muted">{p.intro}</p></div></div>
    <section class="panel"><h2>Steps</h2><ol>{p.steps.map((x) => <li>{x}</li>)}</ol><div class="row"><a class="button" href={p.apply} rel="noopener noreferrer">{p.applyText}</a><a class="button quiet" href={p.source} rel="noopener noreferrer">Read the rules</a></div></section>
    {p.id === 'issn' && <section class="panel" id="portal"><h2>Check with the ISSN Portal</h2>{!s.issn_online && !s.issn_print ? <p>Enter the number under <a href="/editor/settings#f-issn_online">Settings</a> when you have it. This site then compares its name, edition and address with the official record.</p> : <>
      {portalAnswers.length > 0 && <ul class="lights bare">{portalAnswers.map((x) => { const r = JSON.parse(x.result) as IssnResult; return <li><span class={`status ${LIGHT[r.state][0]}`}>{LIGHT[r.state][1]}</span><div><h3>{x.issn}{r.title && `: ${r.title}`}</h3>{r.notes.map((n) => <p>{n}</p>)}<p class="muted">Checked on <When at={x.checked_at} />. <a href={portal(x.issn)} rel="noopener noreferrer">Open the record</a></p></div></li> })}</ul>}
      <form method="post" action="/editor/indexing/issn" class="space"><button class="button quiet">{portalAnswers.length ? 'Check again' : 'Check now'}</button></form></>}</section>}
    <section class="panel"><h2>Answers</h2><p>{left ? `${left} of ${p.items.length} ${left === 1 ? 'is' : 'are'} missing.` : 'All are there.'} Check each one before you send it.</p>
      <ul class="answers bare">{p.items.map((i, n) => <li><div><h3>{i.q}</h3>{i.a ? <p id={`a-${n}`} class="keep">{i.a}</p> : <p><span class="status act">Missing</span></p>}{i.note && <p class="muted">{i.note}</p>}</div>
        {i.a ? <button type="button" class="button quiet small" data-copy={i.a} aria-describedby={`a-${n}`}>Copy</button> : <a class="button quiet small" href={i.fact ? `#f-${i.fact}` : i.fix}>{i.fact ? 'Answer below' : 'Complete it'}<span class="sr">: {i.q}</span></a>}</li>)}</ul></section>
    <section class="panel"><h2>To send along</h2><ul class="entries bare"><li><a href={`/editor/indexing/packs/${p.id}/text`}>All steps and answers, as a text file</a></li>{p.files.map((f) => <li><a href={f.link}>{f.name}</a></li>)}</ul></section>
    {facts.length > 0 && <form method="post" class="panel fields"><h2>Only you can answer</h2><p class="muted">Kept for editors and used in every pack. Readers do not see it.</p>{facts.map((i) => <Field label={FACTS[i.fact!].label} name={i.fact!} value={i.a} max={500} optional hint={FACTS[i.fact!].hint} />)}<div><button class="button">Save the answers</button></div></form>}</Office>)
})
identifiers.post('/editor/indexing/packs/:pack', async (c) => {
  const p = await packOf(c)
  const f = await readForm(c)
  const keys = [...new Set(p.items.flatMap((i) => (i.fact ? [i.fact] : [])))]
  const values = keys.map((k): [Fact, string] => [k, text(f, k, FACTS[k].label, { max: 500, optional: true }).replace(/\s*\n\s*/g, ', ')])
  await c.env.DB.batch(values.map(([k, v]) => (v ? c.env.DB.prepare('INSERT INTO pack_facts (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').bind(k, v) : c.env.DB.prepare('DELETE FROM pack_facts WHERE key = ?').bind(k))))
  return c.redirect(`/editor/indexing/packs/${p.id}?ok=saved`, 303)
})
const download = (c: C, body: string, name: string, type: string) => c.body(`\uFEFF${body}`, 200, { 'content-type': `${type}; charset=utf-8`, 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'private, no-store' })
identifiers.get('/editor/indexing/packs/:pack/text', async (c) => { const p = await packOf(c); return download(c, packText(p, day(now())), `${p.id}-pack.txt`, 'text/plain') })

identifiers.get('/editor/indexing/tables/:table', async (c) => {
  const db = c.env.DB
  const table = c.req.param('table')
  const rows: (string | number | null)[][] = []
  if (table === 'board.csv') {
    rows.push(['Name', 'Role', 'Affiliation'], ...(await all<{ name: string; role: string; affiliation: string }>(db, 'SELECT name, role, affiliation FROM board ORDER BY position, id')).map((b) => [b.name, b.role, b.affiliation]))
  } else if (table === 'issues.csv') {
    rows.push(['Volume', 'Number', 'Year', 'Title', 'Published', 'Articles', 'Address'], ...(await all<Issue & { n: number }>(db, "SELECT i.*, (SELECT COUNT(*) FROM submissions s WHERE s.issue_id = i.id AND s.status = 'published') AS n FROM issues i WHERE i.published_at IS NOT NULL ORDER BY volume, number")).map((i) => [i.volume, i.number, i.year, i.title, i.published_at!.slice(0, 10), i.n, `${origin(c)}/issues/${i.id}`]))
  } else if (table === 'articles.csv') {
    const items = await articles(db, '1', [], 'ORDER BY i.volume DESC, i.number DESC, s.id LIMIT 500')
    rows.push(['Title', 'Title in the other language', 'Type', 'Authors', 'Affiliations', 'Countries', 'Volume', 'Number', 'Year', 'Pages', 'DOI', 'Received', 'Published', 'Address'],
      ...items.map((a) => [a.title, a.title_alt, a.section, names(a.authors), [...new Set(a.authors.map((x) => x.affiliation).filter(Boolean))].join('; '), [...new Set(a.authors.map((x) => x.country).filter(Boolean))].join('; '), a.issue.volume, a.issue.number, a.issue.year, a.pages, a.doi, a.submitted_at.slice(0, 10), a.published_at!.slice(0, 10), `${origin(c)}/article/${a.id}`]))
  } else throw new UserError('This table was not found.', 404)
  return download(c, rows.map(csvRow).join('\r\n'), `${c.get('settings').acronym?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'journal'}-${table}`, 'text/csv')
})

identifiers.post('/editor/indexing/issn', async (c) => {
  const s = c.get('settings')
  const db = c.env.DB
  const numbers = ([[s.issn_online, 'Online'], [s.issn_print, 'Print']] as const).filter((x): x is readonly [string, 'Online' | 'Print'] => !!x[0])
  if (!numbers.length) throw new UserError('Enter an ISSN in Settings first.')
  if (await one(db, "SELECT 1 FROM issn_checks WHERE checked_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')")) throw new UserError('This was checked less than a minute ago.', 429)
  // One after the other, as the Portal asks of programs
  for (const [issn, medium] of numbers) {
    let result: IssnResult
    try { result = await askPortal(issn, medium, s) } catch (e) { if (e instanceof PortalError) throw new UserError(e.message, 503); throw e }
    await run(db, 'INSERT INTO issn_checks (issn, result, checked_at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET result = excluded.result, checked_at = excluded.checked_at', issn, JSON.stringify(result), now())
  }
  return c.redirect('/editor/indexing/packs/issn?ok=issnchecked', 303)
})

/** An issue laid out for paper: cover, imprint, board and contents. For applications that ask to see one. */
identifiers.get('/editor/indexing/sample', async (c) => {
  const db = c.env.DB
  const s = c.get('settings')
  const issues = await all<Issue>(db, 'SELECT * FROM issues ORDER BY published_at IS NULL, volume DESC, number DESC LIMIT 50')
  const chosen = c.req.query('issue')
  const i = chosen ? issues.find((x) => String(x.id) === chosen) : issues[0]
  if (!i) return c.html(<Office c={c} title="Sample issue"><Crumbs /><h1>Sample issue</h1><p>There is no issue yet. <a href="/editor/issues">Create one</a> first.</p></Office>)
  const [items, board] = await Promise.all([articles(db, 's.issue_id = ?', [i.id], undefined, true), all<{ name: string; role: string; affiliation: string }>(db, 'SELECT name, role, affiliation FROM board ORDER BY position, id')])
  const issn = [s.issn_online && `ISSN ${s.issn_online} (online)`, s.issn_print && `ISSN ${s.issn_print} (print)`].filter(Boolean).join(' · ') || 'ISSN: applied for'
  return c.html(<Office c={c} title="Sample issue"><div class="no-print"><Crumbs /><div class="page-head"><div><h1>Sample issue</h1><p class="muted">Cover, imprint, board and contents of an issue, for an application that asks to see one. Print it, or choose “Save as PDF” in the print window.</p></div></div>
      {!i.published_at && <p class="warning">This issue is not published. An online journal usually gets its ISSN only after its first issue is out. The sample says that it is a preview.</p>}{items.length < 5 && <p class="warning">This issue has {items.length === 1 ? 'one article' : `${items.length} articles`}. The ISSN centre wants at least five in a complete issue.</p>}
      <form class="row" data-plain="true"><Field label="Issue" name="issue" value={i.id} options={issues.map((x) => [x.id, `${issueName(x)}${x.published_at ? '' : ', not published'}`] as const)} /><button class="button quiet">Show</button><button type="button" class="button" data-print>Print or save as PDF</button></form></div>
    <article class="sheet"><section class="sheet-cover">{i.cover_key && <img src={coverLink(i)} alt="" />}<p class="sheet-name">{s.name}</p><p>{issueName(i)}</p>{i.title && <p><strong>{i.title}</strong></p>}<p>{issn}</p>{!i.published_at && <p>Preview, not yet published</p>}<p>{s.publisher}</p></section>
      <section class="sheet-page"><h2>Imprint</h2><dl class="facts">{([['Title', s.name], ['Abbreviation', s.acronym], ['ISSN', issn.replace(/^ISSN:? /, '')], ['Publisher', s.publisher], ['Address', s.address], ['Email', s.contact_email], ['Telephone', s.phone], ['Website', origin(c)], ['Frequency', s.frequency], ['Licence', s.licence_name]] as const).filter(([, v]) => v).map(([k, v]) => <div><dt>{k}</dt><dd class="keep">{v}</dd></div>)}</dl>{s.introduction && <><h2>About the journal</h2><p>{fill(s, s.introduction)}</p></>}</section>
      <section class="sheet-page"><h2>Editorial board</h2>{board.length ? <ul class="bare stack">{board.map((b) => <li><strong>{b.name}</strong>, {b.role}{b.affiliation && <><br />{b.affiliation}</>}</li>)}</ul> : <p>No members are listed yet.</p>}</section>
      <section class="sheet-page"><h2>Contents</h2>{items.length ? <ol class="bare stack">{items.map((a) => <li><strong dir="auto">{a.title}</strong><br />{names(a.authors)}{a.pages && <span> · pp. {a.pages}</span>}</li>)}</ol> : <p>No articles have been chosen yet.</p>}</section></article></Office>)
})

// ---------- DOIs ----------
interface DoiRow { id: number; title: string; doi: string; volume: number; number: number; year: number; status: 'queued' | 'registered' | 'failed' | null; registered_at: string | null; message: string; state: DoiState | null; found: string; checked_at: string }
const doiRows = (db: D1Database) => all<DoiRow>(db, `SELECT s.id, s.title, s.doi, i.volume, i.number, i.year, d.status, d.registered_at, COALESCE(d.message, '') AS message, k.state, COALESCE(k.found, '') AS found, COALESCE(k.checked_at, '') AS checked_at
  FROM submissions s JOIN issues i ON i.id = s.issue_id LEFT JOIN doi_deposits d ON d.submission_id = s.id LEFT JOIN doi_checks k ON k.submission_id = s.id AND k.doi = s.doi WHERE s.status = 'published' ORDER BY i.volume DESC, i.number DESC, s.id LIMIT 1000`)
const verdict = (r: DoiRow): [string, string, string] => (!r.doi ? ['act', 'No DOI', ''] : r.status === 'failed' ? ['bad', 'Refused', ''] : r.status === 'queued' && !r.registered_at ? ['act', 'Waiting for Crossref', '']
  : r.state === 'missing' ? ['bad', 'Does not exist', 'Nobody has registered this DOI, so the link fails. Register it, or correct a typing mistake.'] : r.state === 'elsewhere' ? ['bad', 'Leads elsewhere', `It leads to ${r.found}. Send the article to Crossref again, or ask whoever registered the DOI to change the address.`]
    : r.state === 'unknown' ? ['act', 'Could not be checked', 'The DOI service did not answer. Try again later.'] : r.state === 'good' ? ['good', 'Works', ''] : ['', 'Not checked', ''])
identifiers.get('/editor/indexing/dois', async (c) => {
  const s = c.get('settings')
  const rows = await doiRows(c.env.DB)
  const on = active(s).some((p) => p.id === 'crossref') && !!s.crossref_prefix
  const problems = on ? crossref.problems!(c.env, s) : []
  const without = rows.filter((r) => !r.doi).length, failed = rows.filter((r) => r.status === 'failed').length, checkable = rows.filter((r) => r.doi && (!r.status || r.registered_at)).length
  const order = { bad: 0, act: 1, '': 2, good: 3 } as Record<string, number>
  const seen = rows.map((r) => ({ r, v: verdict(r) })).sort((a, b) => order[a.v[0]]! - order[b.v[0]]!)
  return c.html(<Office c={c} title="DOIs"><Crumbs /><div class="page-head"><div><h1>DOIs</h1><p class="muted">{rows.length} published {rows.length === 1 ? 'article' : 'articles'}, {rows.length - without} with a DOI.</p></div></div>
    {!on ? <p class="warning">Crossref DOIs are off, so this site cannot give or register DOIs. The <a href="/editor/indexing/packs/crossref">Crossref pack</a> says how to join, and administrators turn it on under Plugins.</p> : problems.map((p) => <p class="warning">{p}</p>)}
    {on && without > 0 && <section class="panel"><h2>Articles without a DOI</h2><p>{without === 1 ? 'One published article has' : `${without} published articles have`} none. If an article already got one elsewhere, enter it on its own page first: a work should have only one, and it can never be taken back.</p><form method="post" action="/editor/indexing/dois/assign" data-confirm={`Give DOIs to ${without} ${without === 1 ? 'article' : 'articles'} and register them? A registered DOI is permanent.`}><button class="button">Give DOIs to {without === 1 ? 'this article' : `these ${without} articles`}</button></form></section>}
    {on && failed > 0 && <section class="panel"><h2>Refused by Crossref</h2><p>Put right what the list below says, then send them again.</p><form method="post" action="/editor/indexing/dois/again"><button class="button">Send {failed === 1 ? 'it' : `all ${failed}`} again</button></form></section>}
    {checkable > 0 && <section class="panel"><h2>Do the DOIs work?</h2>{s.crossref_test === '1' ? <p>DOIs from Crossref’s test system never work for readers, so there is nothing to check yet.</p> : <><p>Asks doi.org where each DOI leads, and compares it with the address of the article.{checkable > DOI_BATCH && ` ${DOI_BATCH} at a time, beginning with those checked longest ago.`}</p><form method="post" action="/editor/indexing/dois/check"><button class="button quiet">Check now</button></form></>}</section>}
    <section class="panel"><h2>All articles</h2>{seen.length ? <ul class="lights bare">{seen.map(({ r, v }) => <li><span class={`status ${v[0]}`}>{v[1]}</span><div><h3><a class="title-link" href={`/editor/submissions/${r.id}`} dir="auto">{r.title}</a></h3><p>{r.doi ? <a class="mono" href={`https://doi.org/${r.doi}`}>{r.doi}</a> : on ? <span class="muted">Would get <span class="mono">{doiFor(s, r)}</span></span> : null}</p>
      {r.status && r.status !== 'registered' && r.message ? <Refusal message={r.message} /> : v[2] && <p>{v[2]}</p>}{r.checked_at && <p class="muted">Checked on <When at={r.checked_at} /></p>}</div></li>)}</ul> : <p class="muted">Nothing is published yet.</p>}</section></Office>)
})
const plugin = (c: C) => { const s = c.get('settings'); if (!active(s).some((p) => p.id === 'crossref') || !s.crossref_prefix) throw new UserError('Turn on Crossref DOIs under Plugins first.', 409); return s }
identifiers.post('/editor/indexing/dois/assign', async (c) => {
  const s = plugin(c)
  const db = c.env.DB
  const items = await all<{ id: number; volume: number; number: number; year: number }>(db, "SELECT s.id, i.volume, i.number, i.year FROM submissions s JOIN issues i ON i.id = s.issue_id WHERE s.status = 'published' AND s.doi = '' ORDER BY s.id LIMIT 200")
  if (!items.length) throw new UserError('Every published article has a DOI.', 409)
  const ids = items.map((i) => i.id)
  // updated_at tells harvesters that the records have changed
  await db.batch([...assign(db, s, items), db.prepare('UPDATE submissions SET updated_at = ? WHERE id IN (SELECT value FROM json_each(?))').bind(now(), JSON.stringify(ids)),
    db.prepare("INSERT INTO events (submission_id, user_id, action, created_at) SELECT value, ?, 'DOI given', ? FROM json_each(?)").bind(c.get('user')!.id, now(), JSON.stringify(ids)), ...await reindex(db, ids)])
  return c.redirect('/editor/indexing/dois?ok=doisgiven', 303)
})
identifiers.post('/editor/indexing/dois/again', async (c) => {
  plugin(c)
  await run(c.env.DB, "UPDATE doi_deposits SET status = 'queued', queued_at = ?, next_at = ?, attempts = 0 WHERE status = 'failed'", now(), now())
  return c.redirect('/editor/indexing/dois?ok=doisagain', 303)
})
identifiers.post('/editor/indexing/dois/check', async (c) => {
  const s = c.get('settings')
  if (s.crossref_test === '1') throw new UserError('DOIs from Crossref’s test system never work for readers.', 409)
  if (await one(c.env.DB, "SELECT 1 FROM doi_checks WHERE checked_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')")) throw new UserError('This was checked less than a minute ago.', 429)
  await checkDois(c.env.DB, { ...s, site_url: origin(c) })
  return c.redirect('/editor/indexing/dois?ok=doischecked', 303)
})

// ---------- Final PDFs ----------
interface Final { file: number; size: number; id: number; title: string; pages: string; doi: string; language: 'en' | 'ur'; refs: string; status: string; about: string | null; result: string | null; checked_at: string | null; volume: number | null; number: number | null; year: number | null }
const finals = (db: D1Database, ids: number[]) => all<Final>(db, `SELECT f.id AS file, f.size, s.id, s.title, s.pages, s.doi, s.language, s.refs, s.status, k.about, k.result, k.checked_at, i.volume, i.number, i.year FROM submissions s
  JOIN files f ON f.id = (SELECT MAX(id) FROM files WHERE submission_id = s.id AND kind = 'galley') LEFT JOIN pdf_checks k ON k.file_id = f.id LEFT JOIN issues i ON i.id = s.issue_id WHERE s.id IN (SELECT value FROM json_each(?)) ORDER BY s.id`, JSON.stringify(ids))
const about = (c: C, x: Final, people: Article['authors']) => {
  const s = c.get('settings')
  const given = !x.doi && x.volume !== null && active(s).some((p) => p.id === 'crossref') ? doiFor(s, { id: x.id, volume: x.volume, number: x.number!, year: x.year! }) : x.doi
  return { title: x.title, authors: people, pages: x.pages, doi: given, language: x.language, refs: x.refs, journal: s.name ?? '', size: x.size }
}
const Findings: FC<{ result: Finding[]; at: string }> = ({ result, at }) => <><ul class="lights bare">{result.map((f) => <li><span class={`status ${LIGHT[f.state][0]}`}>{LIGHT[f.state][1]}</span><div><h3>{f.name}</h3><p dir="auto">{f.text}</p></div></li>)}</ul><p class="muted">Checked on <When at={at} />. <button type="button" class="button quiet small" data-check-again>Check again</button></p><p role="status" class="muted"></p></>
/** The comparison of each article's final PDF with its page. What was not compared yet, or has changed since, is read by the browser. */
export async function PdfChecks(c: C, ids: number[]) {
  const [found, people] = await Promise.all([finals(c.env.DB, ids), authorsOf(c.env.DB, ids)])
  return <>{found.map((x) => {
    const current = x.result && x.about === aboutOf(about(c, x, people.get(x.id) ?? []))
    return <div class="pdf-check">{found.length > 1 && <h3 dir="auto"><a class="title-link" href={`/editor/submissions/${x.id}`}>{x.title}</a></h3>}<div data-pdf-check={`/editor/submissions/${x.id}/pdf-check`} data-file={x.file} data-auto={current ? undefined : 'true'}>{current ? <Findings result={JSON.parse(x.result!) as Finding[]} at={x.checked_at!} /> : <p role="status" class="muted">Not checked yet. The check starts by itself and needs JavaScript.</p>}</div></div>
  })}</>
}
identifiers.post('/editor/submissions/:id/pdf-check', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const f = await readForm(c)
  const [[x], people] = await Promise.all([finals(db, [s.id]), authorsOf(db, [s.id])])
  if (!x || String(x.file) !== f.file) throw new UserError('There is a newer PDF. Please reload the page.', 409)
  const a = about(c, x, people.get(s.id) ?? [])
  const result = comparePdf(a, readFacts(typeof f.found === 'string' ? f.found : ''))
  const time = now()
  await run(db, 'INSERT INTO pdf_checks (file_id, about, result, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET about = excluded.about, result = excluded.result, checked_at = excluded.checked_at', x.file, aboutOf(a), JSON.stringify(result), time)
  return c.html(<Findings result={result} at={time} />)
})
const PDFS = 20
identifiers.get('/editor/indexing/pdfs', async (c) => {
  const db = c.env.DB
  const u = c.get('user')!
  const at = Math.max(1, Math.min(1000, Number(c.req.query('page')) || 1))
  const rows = await all<{ id: number }>(db, `SELECT s.id FROM submissions s WHERE s.status IN ('scheduled', 'published') AND EXISTS (SELECT 1 FROM files f WHERE f.submission_id = s.id AND f.kind = 'galley')
    AND s.submitter_id <> ?1 AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?2) ORDER BY s.id DESC LIMIT ?3 OFFSET ?4`, u.id, u.email, PDFS + 1, (at - 1) * PDFS)
  const shown = rows.slice(0, PDFS).map((r) => r.id)
  return c.html(<Office c={c} title="Checks of the PDFs"><Crumbs /><div class="page-head"><div><h1>Checks of the PDFs</h1><p class="muted">Whether the first page of each final PDF says the same as the details that Google Scholar reads. The rules come from <a href="https://scholar.google.com/intl/en/scholar/inclusion.html">Google Scholar’s guidelines</a>. Your own articles are left out.</p></div></div>
    <section class="panel">{shown.length ? await PdfChecks(c, shown) : <p>No article with a final PDF is in an issue yet.</p>}</section>
    <div class="row">{at > 1 && <a class="button quiet" href={`?page=${at - 1}`}>Newer articles</a>}{rows.length > PDFS && <a class="button quiet" href={`?page=${at + 1}`}>Older articles</a>}</div></Office>)
})
