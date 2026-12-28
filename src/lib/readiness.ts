import { day } from './text'
import type { Article, Settings } from '../types'
import { all, articles, issueName, one } from './db'
import type { IssnResult } from './issn'
import type { Finding } from './pdfcheck'

/** yes and no are read from the site; ask is for a person to judge. */
export interface Criterion { name: string; state: 'yes' | 'no' | 'ask'; text: string }
export interface Scorecard { id: string; name: string; summary: string; source: string; criteria: Criterion[] }
/** When the rules below were last read at their sources. */
export const RULES_READ = '27 December 2026'

const person = (name: string) => name.toLowerCase().replace(/\b(prof(essor)?|dr|mr|mrs|ms|phd|engr)\b\.?/g, '').match(/[\p{L}\p{M}]+/gu)?.sort().join(' ') ?? ''
const scholarly = (a: Article) => !/book review/i.test(a.section)
const percent = (part: number, whole: number) => Math.round((100 * part) / whole)

export async function readiness(db: D1Database, s: Settings, year = new Date().getUTCFullYear()): Promise<{ cards: Scorecard[]; gaps: { article: Article; missing: string[] }[] }> {
  const [published, board, slugs, facts, portal, pdfs, dois] = await Promise.all([
    articles(db, 'i.id IN (SELECT id FROM issues WHERE published_at IS NOT NULL ORDER BY volume DESC, number DESC LIMIT 6)'),
    all<{ name: string; role: string; affiliation: string }>(db, 'SELECT name, role, affiliation FROM board'),
    all<{ slug: string }>(db, 'SELECT slug FROM pages WHERE published = 1'),
    one<{ total: number; first: string | null; fees: number; copyright: number; underreviewed: number }>(db, `SELECT
      (SELECT COUNT(*) FROM submissions s JOIN sections x ON x.id = s.section_id WHERE s.status = 'published' AND x.title NOT LIKE '%book review%') AS total, (SELECT MIN(published_at) FROM issues) AS first,
      (SELECT COUNT(*) FROM pages WHERE published = 1 AND body LIKE '%{fees}%') AS fees, (SELECT COUNT(*) FROM pages WHERE published = 1 AND body LIKE '%copyright%') AS copyright,
      (SELECT COUNT(*) FROM submissions s JOIN sections x ON x.id = s.section_id WHERE s.status = 'published' AND x.title NOT LIKE '%book review%' AND (SELECT COUNT(DISTINCT reviewer_id) FROM reviews r WHERE r.submission_id = s.id AND r.status = 'completed') < 2) AS underreviewed`),
    all<{ issn: string; result: string }>(db, 'SELECT issn, result FROM issn_checks'),
    all<{ result: string }>(db, "SELECT k.result FROM pdf_checks k JOIN files f ON f.id = k.file_id JOIN submissions s ON s.id = f.submission_id WHERE s.status = 'published' AND f.id = (SELECT MAX(id) FROM files WHERE submission_id = s.id AND kind = 'galley')"),
    one<{ n: number; without: number; broken: number }>(db, "SELECT COUNT(*) AS n, COALESCE(SUM(s.doi = ''), 0) AS without, COALESCE(SUM(k.state IN ('missing', 'elsewhere')), 0) AS broken FROM submissions s LEFT JOIN doi_checks k ON k.submission_id = s.id AND k.doi = s.doi WHERE s.status = 'published'"),
  ])
  const record = portal.filter((p) => p.issn === s.issn_online || p.issn === s.issn_print).map((p) => JSON.parse(p.result) as IssnResult)
  const wrong = record.find((r) => r.state === 'bad')
  const poor = pdfs.filter((p) => (JSON.parse(p.result) as Finding[]).some((x) => x.state === 'bad')).length
  const f = facts!
  const page = (slug: string) => slugs.some((p) => p.slug === slug)
  const is = (name: string, good: unknown, yes: string, no: string): Criterion => ({ name, state: good ? 'yes' : 'no', text: good ? yes : no })
  const ask = (name: string, text: string): Criterion => ({ name, state: 'ask', text })
  const none = 'No issue has been published yet.'

  const issues = [...new Map(published.map((a) => [a.issue.id, a.issue])).values()].map((i) => ({ issue: i, items: published.filter((a) => a.issue.id === i.id && scholarly(a)) }))
  const latest = issues.slice(0, 2)
  const members = new Set(board.map((b) => person(b.name)).filter(Boolean))
  const byBoard = (items: Article[]) => items.filter((a) => a.authors.some((x) => members.has(person(`${x.given_name} ${x.family_name}`)))).length
  const recent = f.total >= 1 ? published.filter((a) => scholarly(a) && Date.parse(a.published_at!) > Date.now() - 365 * 86_400_000).length : 0

  const issn = is('ISSN', (s.issn_online || s.issn_print) && !wrong, record.length ? 'Entered here, and found on the ISSN Portal.' : 'Entered and shown on the site. Check it against the ISSN Portal, because the names must match exactly.', wrong ? wrong.notes[0]! : 'Not entered. The ISSN pack below says how to get one.')
  const identifiers = is('DOIs that work', dois!.n && !dois!.without && !dois!.broken, 'Every published article has one, and no broken one is known.', !dois!.n ? none : dois!.without ? `${dois!.without} of ${dois!.n} published articles have no DOI.` : `${dois!.broken} of ${dois!.n} DOIs do not lead to their article.`)
  const ethics = is('Publication ethics statement', page('ethics'), 'Published.', 'The page is not published.')
  const review = is('Peer review policy', page('peer-review'), 'Published.', 'The page is not published.')
  const englishRecords = is('English titles and abstracts', published.every((a) => a.language === 'en' || (a.title_alt && a.abstract_alt)), 'Every article has them. The submission form requires them.', 'Some articles in Urdu have no English title or abstract.')
  const launched = is('Site open to everyone', s.launched === '1', 'The journal is launched.', 'The journal is not launched, so search engines are kept out.')
  const reviewers = is('Two reviews for each article', f.total && !f.underreviewed, 'Every published article had at least two.', f.total ? `${f.underreviewed} of ${f.total} published articles had fewer than two reviews on this site.` : none)
  const contact = is('Contact details', s.contact_email && s.address && s.publisher, 'Publisher, address and email are on every page.', 'Complete the publisher, address and contact email in Settings.')

  const lastYear = issues.filter((i) => day(i.issue.published_at!).startsWith(String(year - 1)))
  const thin = lastYear.filter((i) => i.items.length < 5)
  const repeats = latest.flatMap(({ issue, items }) => {
    const count = new Map<string, number>()
    for (const a of items) for (const x of new Set(a.authors.map((y) => y.email))) count.set(x, (count.get(x) ?? 0) + 1)
    return [...count.values()].some((n) => n > 1) ? [issueName(issue)] : []
  })
  const places = latest.flatMap(({ items }) => items)
  const inhouse = places.filter((a) => a.authors.some((x) => x.affiliation && s.publisher && x.affiliation.toLowerCase().includes(s.publisher.toLowerCase()))).length
  const advisory = board.some((b) => /advis/i.test(b.role))
  const old = !!f.first && Date.parse(f.first) < Date.now() - 365 * 86_400_000

  const cards: Scorecard[] = [
    { id: 'scholar', name: 'Google Scholar', summary: 'No application is needed. It finds articles by itself once the site is open.', source: 'https://scholar.google.com/intl/en/scholar/inclusion.html', criteria: [
      launched,
      is('Articles to find', published.length, 'Each has its own address, a free abstract and the details Scholar reads.', none),
      is('Full text as PDF', published.length && published.every((a) => a.galley), 'Every article in the latest issues has one, well under the limit of 5 MB.', published.length ? 'Some articles have no PDF.' : none),
      pdfs.length ? is('PDFs agree with their pages', !poor, `${pdfs.length} checked: text can be searched, and title and authors match.`, `${poor} of ${pdfs.length} checked PDFs need a look. See “Checks of the PDFs” below.`)
        : ask('PDFs agree with their pages', 'Title and authors in the PDF must match the page, and the text must be searchable. See “Checks of the PDFs” below.'),
    ] },
    { id: 'doaj', name: 'DOAJ', summary: 'Free. Also counts as international indexing for the HEC. Upload the file below after the journal is accepted.', source: 'https://doaj.org/apply/guide/', criteria: [
      issn, launched,
      is('Publishing history', old || f.total >= 10, 'More than a year, or at least ten research articles.', `A new journal needs more than a year of publishing, or ten research articles. It has ${f.total}.`),
      is('Five research articles a year', recent >= 5, `${recent} in the last 12 months.`, `${recent} in the last 12 months.`),
      is('Editorial board of five or more', board.length >= 5, `${board.length} people are listed.`, `${board.length} ${board.length === 1 ? 'person is' : 'people are'} listed.`),
      is('Affiliation of every board member', board.length && board.every((b) => b.affiliation), 'All have one.', board.length ? `Missing for: ${board.filter((b) => !b.affiliation).map((b) => b.name).slice(0, 5).join(', ')}.` : 'The board is empty.'),
      is('Open access and licence', page('open-access') && s.licence_url, `Policy published, ${s.licence_name}.`, 'Publish the open access policy and enter the licence in Settings.'),
      is('Copyright terms', f.copyright, 'Stated on a published page. Check that they agree with the licence.', 'No published page states them.'),
      is('Author charges', f.fees, 'Stated on the site, and kept in step with the fee settings.', 'No published page states them.'),
      is('Aims, guidelines and review process', page('about') && page('guidelines') && page('peer-review'), 'All published.', 'Publish the pages About, Author guidelines and Peer review.'),
      contact,
      is('Few articles by the board', latest.length && latest.every((i) => byBoard(i.items) <= i.items.length * 0.25), 'At most 25% in each of the two latest issues, going by names. Reviewers count too, so check them.', latest.length ? `More than 25% in: ${latest.filter((i) => byBoard(i.items) > i.items.length * 0.25).map((i) => issueName(i.issue)).join(', ')}.` : none),
      reviewers, identifiers,
      ask('Named contact person', 'DOAJ asks for a person as well as the journal’s own email address.'),
    ] },
    { id: 'hec', name: 'HEC Pakistan, category Y', summary: 'National recognition. The HEC sets the dates for applications and charges a fee. International indexing must follow within five years.', source: 'https://uoc.edu.pk/Downloads/HEC%20Journals%20and%20Publication%20Policy%202024-As%20amended%20wef%2005-11-2025.pdf', criteria: [
      issn, contact, review, ethics, englishRecords, reviewers,
      is('Five articles in every issue last year', lastYear.length && !thin.length, `All issues of ${year - 1} had at least five.`, lastYear.length ? `Fewer than five in: ${thin.map((i) => issueName(i.issue)).join(', ')}.` : `No issue was published in ${year - 1}.`),
      is('Separate editorial and advisory boards', board.length && advisory && board.some((b) => !/advis/i.test(b.role)), 'Both are listed.', advisory ? 'Only an advisory board is listed.' : 'No advisory board is listed. Give its members a role with the word “Advisory”.'),
      is('No articles by editors or board members', places.length && !byBoard(places), 'None in the two latest issues, going by names.', places.length ? `${byBoard(places)} in the two latest issues.` : none),
      is('One article per author in an issue', places.length && !repeats.length, 'Nobody appears twice in the two latest issues.', places.length ? `Someone appears more than once in: ${repeats.join(', ')}.` : none),
      is('At most 20% from the journal’s own institution', places.length && inhouse <= places.length * 0.2, `${places.length ? percent(inhouse, places.length) : 0}% in the two latest issues, going by affiliations that name the publisher.`, places.length ? `${percent(inhouse, places.length)}% in the two latest issues.` : none),
      ask('Board members’ degrees', 'All need a PhD in a relevant field and a strong publication record.'),
      ask('Registration of the publisher', 'A society must be registered with the SECP or the Registrar of Societies.'),
      ask('Funding stated on the site', 'The sources of funding and sponsorship must be public. The page About is a good place.'),
      ask('Issues on time', 'Issues must appear in the months that the journal promises.'),
    ] },
    { id: 'scopus', name: 'Scopus', summary: 'Selective. Experts also judge the quality of the articles, how often they are cited, and how international the authors and editors are.', source: 'https://www.elsevier.com/products/scopus/content/content-policy-and-selection', criteria: [
      issn, review, ethics, englishRecords, launched,
      is('Publication history', issues.length >= 4, `${issues.length === 6 ? 'At least 6' : issues.length} issues are published.`, `${issues.length} ${issues.length === 1 ? 'issue is' : 'issues are'} published. Scopus sets no number, but needs enough to judge; this site suggests two years.`),
      ask('Issues on time', 'No delays or gaps in the schedule.'),
      ask('International authors and editors', 'Scopus looks for a broad spread of countries.'),
      ask('Reputation', 'Articles should be cited by journals already in Scopus.'),
    ] },
  ]
  cards.push({ id: 'wos', name: 'Web of Science', summary: 'Selective. New journals are judged by 24 quality criteria and enter the Emerging Sources Citation Index. There is no wait after the first check, but at least two years after a failed full evaluation.', source: 'https://clarivate.com/academia-government/scientific-and-academic-research/research-discovery-and-referencing/web-of-science/web-of-science-core-collection/editorial-selection-process/journal-evaluation-process-selection-criteria/', criteria: [
    issn, contact, review, ethics, launched, englishRecords,
    is('Website of the publisher', s.publisher_url, 'Linked from every page. It must link back to this journal.', 'Enter it in Settings. Both websites must link to each other.'),
    is('Stated frequency', s.frequency, `${s.frequency}. Issues must appear as promised.`, 'Enter it in Settings.'),
    is('Affiliations of the board', board.length && board.every((b) => b.affiliation), 'All have one. Give the country as well.', board.length ? 'Some members have none.' : 'The board is empty.'),
    is('Affiliation and country of every author', published.length && published.every((a) => a.authors.every((x) => x.affiliation && x.country)), 'Complete in the latest issues.', published.length ? 'Some are missing. See the gaps below.' : none),
    is('Funding stated in articles', published.length && published.filter(scholarly).every((a) => a.funding), 'Every research article states it.', published.length ? 'Some research articles say nothing about funding.' : none),
    ask('References in Roman script', 'Cited works, names and affiliations must be readable in Roman script, also in Urdu articles.'),
    ask('Contacts for editing and production', 'Both are asked for by name.'),
    ask('Depth and reach', 'Enough articles across the whole scope, with authors and editors who publish in the field and come from different places.'),
  ] })
  const gaps = published.map((a) => ({ article: a, missing: [
    !a.galley && 'PDF', !a.pages && 'pages', !a.doi && 'DOI', !a.keywords && 'keywords', !a.refs && scholarly(a) && 'references', a.authors.some((x) => !x.affiliation) && 'an affiliation', a.authors.some((x) => !x.country) && 'a country', a.authors.some((x) => !x.orcid) && 'an ORCID iD',
  ].filter((x): x is string => !!x) })).filter((g) => g.missing.length)
  return { cards, gaps }
}
