import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type Article, type C, type FileRow, type Issue, UserError } from '../types'
import { bibtex, cite, firstPage, lastPage, ris, STYLES, type Style } from '../lib/cite'
import { all, articles, issueName, matchQuery, one, publishedIssues } from '../lib/db'
import { sendFile } from '../lib/files'
import { countryName, id } from '../lib/form'
import { countUse, homeMetrics, niceMaximum } from '../lib/metrics'
import { fill, links, list, markup, number, plain } from '../lib/text'
import { ArticleCard, Field, Page, When, names, origin } from '../views/ui'

interface Announcement { id: number; title: string; body: string; published_at: string }

export const publicRoutes = new Hono<App>()

const article = async (c: C): Promise<Article> => {
  const [found] = await articles(c.env.DB, 's.id = ?', [id(c)])
  if (!found) throw new UserError('This article was not found.', 404)
  return found
}

publicRoutes.get('/', async (c) => {
  const s = c.get('settings')
  const [[issue], news, metrics] = await Promise.all([
    publishedIssues(c.env.DB),
    all<Announcement>(c.env.DB, 'SELECT * FROM announcements ORDER BY published_at DESC, id DESC LIMIT 3'),
    homeMetrics(c.env.DB),
  ])
  const contents = issue ? await articles(c.env.DB, 's.issue_id = ?', [issue.id]) : []
  const sections = [...new Set(contents.map((a) => a.section))]
  const { totals } = metrics
  const introduction = fill(s, s.introduction ?? '')
  const hasTotals = totals.articles > 0
  const indexing = links(s.indexing ?? '')
  const authorLinks = links(s.author_links ?? '')
  const facts: [string, string, string?][] = [['Publisher', s.publisher ?? '', s.publisher_url], ['Frequency', s.frequency ?? ''], ['Licence', s.licence_name ?? '', s.licence_url], ['Metadata', 'OAI-PMH', '/oai?verb=Identify']]
  return c.html(
    <Page c={c} description={introduction} citing>
      <section class={`hero${hasTotals ? ' has-totals' : ''}`}>
        <div class="hero-main">
          <ul class="labels bare">{list(s.labels ?? '').map((l) => <li>{l}</li>)}</ul>
          <h1>{s.name}</h1>
          <p>{introduction}</p>
          <form class="hero-search" action="/search" role="search">
            <label class="sr" for="hero-q">Search articles</label>
            <input id="hero-q" type="search" name="q" placeholder="Title, author, keyword or DOI" />
            <button class="button accent">Search</button>
          </form>
          <div class="row">
            {s.accepting === '1' && <a class="button accent" href="/submit">Submit a manuscript</a>}
            {issue ? <a class="button glass" href="/issues">View all issues</a> : <a class="button glass" href="/p/about">About the journal</a>}
          </div>
        </div>
        <div class="edition">
          <span class="label">{issue ? 'Current issue' : 'First issue'}</span>
          <div class="cover" aria-hidden="true">
            {s.issn_online && <span class="mono">e-ISSN {s.issn_online}</span>}
            <strong>{s.name}</strong><small>{issue ? issueName(issue) : s.publisher}</small>
          </div>
          {issue ? <><h2>{issueName(issue)}</h2><p>Published <When at={issue.published_at!} /></p><a class="button" href={`/issues/${issue.id}`}>Table of contents</a></>
            : <><h2>In preparation</h2><p>Articles will appear here when the first issue is published.</p></>}
        </div>
      </section>
      {hasTotals && <dl class="totals">
        {([['Published articles', totals.articles], ['Published issues', totals.issues], ['Published authors', totals.authors], ['Author countries', totals.countries]] as const).map(([k, v]) => <div><dt>{k}</dt><dd>{number(v)}</dd></div>)}
      </dl>}
      {indexing.length > 0 && <section class="indexing"><h2>Indexed and archived in</h2><ul class="bare row">{indexing.map((i) => <li>{i.url ? <a href={i.url}>{i.label}</a> : <span>{i.label}</span>}</li>)}</ul></section>}

      <div class="columns space">
        <div>
          {issue && <section>
            <div class="section-head"><h2>In this issue</h2><a class="pill mono" href={`/issues/${issue.id}`}>{issueName(issue)}</a></div>
            {sections.length > 1 && <div class="filters" role="group" aria-label="Filter by section" hidden>
              <button type="button" data-filter="">All sections</button>{sections.map((x) => <button type="button" data-filter={x}>{x}</button>)}<span role="status"></span>
            </div>}
            <ul class="cards">{contents.map((a) => <li data-section={a.section}><ArticleCard a={a} /></li>)}</ul>
          </section>}
          <section class={issue ? 'news' : ''}>
            <div class="section-head"><h2>Announcements</h2>{news.length > 0 && <a class="pill" href="/announcements">View all</a>}</div>
            <div class="panel">{news.length ? <News items={news} heading="h3" /> : <p class="muted">There are no announcements yet.</p>}</div>
          </section>
        </div>
        <aside class="side" aria-label="Journal information">
          <section class="block"><h2>Journal details</h2><dl class="facts">
            {facts.filter(([, v]) => v).map(([k, v, url]) => <div><dt>{k}</dt><dd>{url ? <a href={url}>{v}</a> : v}</dd></div>)}
          </dl></section>
          {(authorLinks.length > 0 || c.get('pages').length > 0) && <section class="block"><h2>For authors</h2><ul>
            {c.get('pages').filter((p) => p.slug !== 'about' && p.slug !== 'privacy').map((p) => <li><a href={`/p/${p.slug}`}>{p.title}</a></li>)}
            {authorLinks.map((l) => <li>{l.url ? <a href={l.url}>{l.label}</a> : l.label}</li>)}
            <li><a href="/register">Create an account</a></li>
          </ul></section>}
          {metrics.read.length > 0 && <section class="block"><h2>Most read in 30 days</h2><ol class="ranked">
            {metrics.read.map((r) => <li><a href={`/article/${r.id}`}>{r.title}</a><small>{number(r.views)} views · {number(r.downloads)} downloads</small></li>)}
          </ol></section>}
        </aside>
      </div>
      {metrics.months && <Readership months={metrics.months} />}
      {metrics.countries.length > 0 && <Countries rows={metrics.countries} />}
    </Page>,
  )
})

const News: FC<{ items: Announcement[]; heading: 'h2' | 'h3' }> = ({ items, heading: H }) => (
  <ul class="entries bare">{items.map((n) => <li><span class="mono muted"><When at={n.published_at} /></span><H><a class="title-link" href={`/announcements/${n.id}`}>{n.title}</a></H><p class="muted">{plain(n.body).slice(0, 200)}</p></li>)}</ul>
)

const Readership: FC<{ months: NonNullable<Awaited<ReturnType<typeof homeMetrics>>['months']> }> = ({ months }) => {
  const max = niceMaximum(Math.max(...months.flatMap((m) => [m.views, m.downloads])))
  const views = months.reduce((n, m) => n + m.views, 0)
  const downloads = months.reduce((n, m) => n + m.downloads, 0)
  return (
    <section class="panel figure">
      <h2>Readership</h2><p>Abstract views and full-text downloads over the last 12 complete months.</p>
      <dl class="tiles"><div><dt>Abstract views</dt><dd>{number(views)}</dd></div><div><dt>Downloads</dt><dd>{number(downloads)}</dd></div><div><dt>Monthly average, views and downloads</dt><dd>{number(Math.round((views + downloads) / 12))}</dd></div></dl>
      <ul class="legend bare" aria-hidden="true"><li class="is-views">Abstract views</li><li class="is-downloads">Downloads</li></ul>
      <div class="plot" aria-hidden="true">
        <div class="axis">{[4, 3, 2, 1, 0].map((q) => <span>{number((max * q) / 4)}</span>)}</div>
        <div class="bars">{months.map((m) => <div class="month">
          <div class="twin"><i class="is-views" style={`height:${(100 * m.views) / max}%`}></i><i class="is-downloads" style={`height:${(100 * m.downloads) / max}%`}></i></div>
          <span class="month-label">{m.label}</span>
          <div class="tip"><strong>{m.name}</strong><span class="is-views">{number(m.views)} views</span><span class="is-downloads">{number(m.downloads)} downloads</span></div>
        </div>)}</div>
      </div>
      <details><summary>Show as table</summary><table><thead><tr><th scope="col">Month</th><th scope="col" class="num">Abstract views</th><th scope="col" class="num">Downloads</th></tr></thead>
        <tbody>{months.map((m) => <tr><th scope="row">{m.name}</th><td class="num">{number(m.views)}</td><td class="num">{number(m.downloads)}</td></tr>)}</tbody></table></details>
    </section>
  )
}

const Countries: FC<{ rows: { name: string; authors: number }[] }> = ({ rows }) => (
  <section class="panel figure">
    <h2>Where our authors work</h2><p>Countries given by authors of published articles.</p>
    <ul class="countries">{rows.slice(0, 10).map((r) => <li><span>{r.name}</span><span class="muted">{r.authors}</span><i style={`width:${(100 * r.authors) / rows[0]!.authors}%`} aria-hidden="true"></i></li>)}</ul>
    {rows.length > 10 && <p class="muted">And {rows.length - 10} more.</p>}
  </section>
)

publicRoutes.get('/current', async (c) => {
  const [issue] = await publishedIssues(c.env.DB)
  return c.redirect(issue ? `/issues/${issue.id}` : '/issues')
})

publicRoutes.get('/issues', async (c) => {
  const issues = await all<Issue & { n: number }>(c.env.DB, "SELECT i.*, (SELECT COUNT(*) FROM submissions s WHERE s.issue_id = i.id AND s.status = 'published') AS n FROM issues i WHERE published_at IS NOT NULL ORDER BY volume DESC, number DESC")
  return c.html(<Page c={c} title="Archive"><div class="page-head"><h1>Archive</h1></div><div class="panel">
    {issues.length ? <ul class="entries bare">{issues.map((i) => <li><h2><a class="title-link" href={`/issues/${i.id}`}>{issueName(i)}{i.title && `: ${i.title}`}</a></h2><p class="muted">Published <When at={i.published_at!} /> · {i.n} {i.n === 1 ? 'article' : 'articles'}</p></li>)}</ul> : <p>No issue has been published yet.</p>}
  </div></Page>)
})

publicRoutes.get('/issues/:id', async (c) => {
  const issue = await one<Issue>(c.env.DB, 'SELECT * FROM issues WHERE id = ? AND published_at IS NOT NULL', id(c))
  if (!issue) throw new UserError('This issue was not found.', 404)
  const contents = await articles(c.env.DB, 's.issue_id = ?', [issue.id])
  return c.html(<Page c={c} title={issueName(issue)} citing>
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/issues">Archive</a> / {issueName(issue)}</nav>
    <div class="page-head"><div><h1>{issue.title || issueName(issue)}</h1><p class="muted">{issue.title && `${issueName(issue)} · `}Published <When at={issue.published_at!} /></p></div></div>
    {issue.description && <div class="prose">{markup(issue.description)}</div>}
    <div class="stack">{[...new Set(contents.map((a) => a.section))].map((x) => <section><h2>{x}</h2><ul class="cards">{contents.filter((a) => a.section === x).map((a) => <li><ArticleCard a={a} /></li>)}</ul></section>)}</div>
  </Page>)
})

publicRoutes.get('/article/:id', async (c) => {
  const a = await article(c)
  const s = c.get('settings')
  const base = origin(c)
  const url = `${base}/article/${a.id}`
  countUse(c, a.id, 'views')
  // Read by Google Scholar and reference managers
  const tags: [string, string][] = [
    ['citation_title', a.title], ...a.authors.flatMap((x) => [['citation_author', `${x.family_name}, ${x.given_name}`], ['citation_author_institution', x.affiliation], ['citation_author_orcid', x.orcid && `https://orcid.org/${x.orcid}`]] as [string, string][]),
    ['citation_publication_date', a.published_at!.slice(0, 10).replace(/-/g, '/')], ['citation_journal_title', s.name ?? ''], ['citation_issn', s.issn_online || s.issn_print || ''], ['citation_volume', String(a.issue.volume)], ['citation_issue', String(a.issue.number)],
    ['citation_firstpage', firstPage(a.pages)], ['citation_lastpage', lastPage(a.pages)], ['citation_doi', a.doi], ['citation_publisher', s.publisher ?? ''], ['citation_abstract_html_url', url], ['citation_pdf_url', a.galley ? `${url}/pdf` : ''], ['citation_language', 'en'],
    ...list(a.keywords).map((k) => ['citation_keywords', k] as [string, string]), ...list(a.refs, /\n/).map((r) => ['citation_reference', r] as [string, string]),
  ]
  return c.html(<Page c={c} title={a.title} description={plain(a.abstract)} citing head={<>{tags.filter(([, v]) => v).map(([name, content]) => <meta name={name} content={content} />)}<link rel="canonical" href={url} /></>}>
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/issues">Archive</a> / <a href={`/issues/${a.issue.id}`}>{issueName(a.issue)}</a> / {a.section}</nav>
    <div class="columns">
      <article class="panel">
        <h1>{a.title}</h1>
        <ul class="bare stack prose">{a.authors.map((x) => <li><strong>{x.given_name} {x.family_name}</strong>{x.orcid && <> · <a class="mono" href={`https://orcid.org/${x.orcid}`}>ORCID {x.orcid}</a></>}<br /><span class="muted">{[x.affiliation, countryName(x.country)].filter(Boolean).join(', ')}</span></li>)}</ul>
        <div class="prose">
          <h2>Abstract</h2><p class="keep">{a.abstract}</p>
          {a.keywords && <><h2>Keywords</h2><p>{list(a.keywords).join('; ')}</p></>}
          <h2 id="citation">How to cite</h2><p>{cite(a, s, 'apa', url)}</p>
          {a.refs && <><h2>References</h2>{list(a.refs, /\n/).map((r) => <p>{r}</p>)}</>}
        </div>
      </article>
      <aside class="side" aria-label="Article details">
        {!!a.galley && <a class="button accent" href={`/article/${a.id}/pdf`}>Read the full text (PDF)</a>}
        <a class="button quiet" href="#citation" data-cite={`/article/${a.id}`}>Cite this article</a>
        <section class="block"><h2>Article details</h2><dl class="facts">
          <div><dt>Published</dt><dd><When at={a.published_at!} /></dd></div><div><dt>Received</dt><dd><When at={a.submitted_at} /></dd></div>
          <div><dt>Issue</dt><dd><a href={`/issues/${a.issue.id}`}>{issueName(a.issue)}</a></dd></div>
          {a.pages && <div><dt>Pages</dt><dd>{a.pages}</dd></div>}
          {a.doi && <div><dt>DOI</dt><dd><a class="mono" href={`https://doi.org/${a.doi}`}>{a.doi}</a></dd></div>}
          <div><dt>Views</dt><dd>{number(a.views)}</dd></div><div><dt>Downloads</dt><dd>{number(a.downloads)}</dd></div>
          {s.licence_name && <div><dt>Licence</dt><dd>{s.licence_url ? <a href={s.licence_url} rel="license">{s.licence_name}</a> : s.licence_name}</dd></div>}
        </dl></section>
        <section class="block"><h2>Export</h2><ul><li><a href={`/article/${a.id}/ris`}>RIS (EndNote, Zotero, Mendeley)</a></li><li><a href={`/article/${a.id}/bib`}>BibTeX</a></li></ul></section>
      </aside>
    </div>
  </Page>)
})

publicRoutes.get('/article/:id/pdf', async (c) => {
  const a = await article(c)
  const file = await one<FileRow>(c.env.DB, "SELECT * FROM files WHERE submission_id = ? AND kind = 'galley' ORDER BY id DESC LIMIT 1", a.id)
  if (!file) throw new UserError('The full text of this article is not available.', 404)
  const response = await sendFile(c, file, { inline: `${(c.get('settings').acronym || 'article').toLowerCase().replace(/[^a-z0-9]/g, '')}-${a.id}.pdf` })
  if (response.status !== 304) countUse(c, a.id, 'downloads')
  return response
})
publicRoutes.get('/article/:id/cite', async (c) => {
  const style = c.req.query('style') ?? 'apa'
  if (!Object.hasOwn(STYLES, style)) throw new UserError('This citation style is not available.')
  const a = await article(c)
  return c.text(cite(a, c.get('settings'), style as Style, `${origin(c)}/article/${a.id}`))
})
publicRoutes.get('/article/:id/ris', async (c) => {
  const a = await article(c)
  return c.body(ris(a, c.get('settings'), `${origin(c)}/article/${a.id}`), 200, { 'content-type': 'application/x-research-info-systems; charset=utf-8', 'content-disposition': `attachment; filename="article-${a.id}.ris"` })
})
publicRoutes.get('/article/:id/bib', async (c) => {
  const a = await article(c)
  return c.body(bibtex(a, c.get('settings'), `${origin(c)}/article/${a.id}`), 200, { 'content-type': 'application/x-bibtex; charset=utf-8', 'content-disposition': `attachment; filename="article-${a.id}.bib"` })
})

const PER_PAGE = 20
publicRoutes.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 200)
  const section = /^\d{1,9}$/.test(c.req.query('section') ?? '') ? Number(c.req.query('section')) : 0
  const year = /^\d{4}$/.test(c.req.query('year') ?? '') ? Number(c.req.query('year')) : 0
  const page = Math.max(1, Math.min(1000, parseInt(c.req.query('page') ?? '1', 10) || 1))
  const [sections, years] = await Promise.all([
    all<{ id: number; title: string }>(c.env.DB, 'SELECT id, title FROM sections ORDER BY position'),
    all<{ year: number }>(c.env.DB, 'SELECT DISTINCT year FROM issues WHERE published_at IS NOT NULL ORDER BY year DESC'),
  ])
  const match = matchQuery(q)
  const where = ['1']
  const params: (string | number)[] = []
  if (match) { where.push('s.id IN (SELECT rowid FROM article_search WHERE article_search MATCH ?)'); params.push(match) }
  if (section) { where.push('s.section_id = ?'); params.push(section) }
  if (year) { where.push('i.year = ?'); params.push(year) }
  // Text that holds no letters or digits cannot match anything
  const asked = !!(q || section || year)
  const results = asked && !(q && !match) ? await articles(c.env.DB, where.join(' AND '), [...params, PER_PAGE + 1, (page - 1) * PER_PAGE], 'ORDER BY s.published_at DESC, s.id DESC LIMIT ? OFFSET ?') : []
  const link = (p: number) => `/search?${new URLSearchParams({ q, section: section ? String(section) : '', year: year ? String(year) : '', page: String(p) })}`
  return c.html(<Page c={c} title={q ? `Search: ${q}` : 'Search'} citing>
    <div class="page-head"><h1>Search</h1></div>
    <form class="panel fields" role="search">
      <Field label="Title, author, keyword, abstract or DOI" name="q" type="search" value={q} optional />
      <div class="pair">
        <Field label="Section" name="section" optional value={section || ''} options={[['', 'All sections'], ...sections.map((x) => [x.id, x.title] as const)]} />
        <Field label="Year" name="year" optional value={year || ''} options={[['', 'All years'], ...years.map((y) => [y.year, String(y.year)] as const)]} />
      </div>
      <div><button class="button">Search</button></div>
    </form>
    {asked && <section class="space">
      <h2 class="results">{results.length ? 'Results' : 'No articles match your search'}</h2>
      <ul class="cards">{results.slice(0, PER_PAGE).map((a) => <li><ArticleCard a={a} showIssue /></li>)}</ul>
      <nav class="row" aria-label="Result pages">{page > 1 && <a class="button quiet" href={link(page - 1)}>Newer</a>}{results.length > PER_PAGE && <a class="button quiet" href={link(page + 1)}>Older</a>}</nav>
    </section>}
  </Page>)
})

publicRoutes.get('/announcements', async (c) => {
  const items = await all<Announcement>(c.env.DB, 'SELECT * FROM announcements ORDER BY published_at DESC, id DESC LIMIT 100')
  return c.html(<Page c={c} title="Announcements"><div class="page-head"><h1>Announcements</h1></div><div class="panel">{items.length ? <News items={items} heading="h2" /> : <p>There are no announcements yet.</p>}</div></Page>)
})
publicRoutes.get('/announcements/:id', async (c) => {
  const n = await one<Announcement>(c.env.DB, 'SELECT * FROM announcements WHERE id = ?', id(c))
  if (!n) throw new UserError('This announcement was not found.', 404)
  return c.html(<Page c={c} title={n.title} description={plain(n.body)}><nav class="crumbs" aria-label="Breadcrumb"><a href="/announcements">Announcements</a></nav><article class="panel"><h1>{n.title}</h1><p class="muted"><When at={n.published_at} /></p><div class="prose">{markup(n.body)}</div></article></Page>)
})
publicRoutes.get('/board', async (c) => {
  const people = await all<{ name: string; role: string; affiliation: string }>(c.env.DB, 'SELECT * FROM board ORDER BY position, id')
  return c.html(<Page c={c} title="Editorial board"><div class="page-head"><h1>Editorial board</h1></div><div class="panel">
    {people.length ? <div class="stack">{[...new Set(people.map((p) => p.role))].map((role) => <section><h2>{role}</h2><ul class="entries bare">{people.filter((p) => p.role === role).map((p) => <li><strong>{p.name}</strong><p class="muted">{p.affiliation}</p></li>)}</ul></section>)}</div> : <p>The editorial board will be announced here.</p>}
  </div></Page>)
})
publicRoutes.get('/p/:slug', async (c) => {
  const user = c.get('user')
  const p = await one<{ title: string; body: string; published: number }>(c.env.DB, 'SELECT * FROM pages WHERE slug = ?', c.req.param('slug'))
  if (!p || (!p.published && !user?.is_editor && !user?.is_admin)) throw new UserError('This page was not found.', 404)
  const body = fill(c.get('settings'), p.body)
  return c.html(<Page c={c} title={p.title} description={plain(body)}><article class="panel"><h1>{p.title}</h1>{!p.published && <p class="warning">This page is a draft. Only editors can see it.</p>}<div class="prose">{markup(body)}</div></article></Page>)
})
