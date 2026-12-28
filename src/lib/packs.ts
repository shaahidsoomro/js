// What each index, the ISSN centre and Crossref ask for, answered from what this site knows.
// Sources were read on 27 December 2026: issn.org, crossref.org, doaj.org (form version 3.2), clarivate.com, elsevier.com and the HEC policy of 2024 as amended.
import { day } from './text'
import type { Article, Issue, Settings } from '../types'
import { active } from '../plugins'
import { all, articles, one, publishedIssues } from './db'

/** Answers only people can give. Asked once and used in every pack that needs them. */
export const FACTS = {
  contact: { label: 'Contact person', hint: 'Name and role of the person whom indexes may write to.' },
  funding: { label: 'Who funds the journal', hint: 'The HEC asks for this on the website too.' },
  subjects: { label: 'Subject keywords', hint: 'Up to six in English, separated by semicolons.' },
  start: { label: 'First year with an open licence', hint: 'The year of the first issue, if every article was open from the start.' },
  copyright: { label: 'Who holds the copyright', hint: 'DOAJ asks whether authors keep the copyright and all publishing rights.' },
  plagiarism: { label: 'Check for copied text', hint: 'Which service is used for every manuscript, or that none is.' },
  archive: { label: 'Long-term archive', hint: 'Name a service only if it already receives the articles.' },
  repository: { label: 'Policy on repositories', hint: 'Which versions authors may put in a repository, and where the journal says so.' },
  billing: { label: 'Billing contact and address', hint: 'For Crossref. Free membership needs a mailing and a billing address in an eligible country.' },
  technical: { label: 'Technical contact', hint: 'Who receives messages about DOIs that do not work.' },
  budget: { label: 'Publishing income or costs in a year', hint: 'The higher of the two, in US dollars. Crossref sets its fee by it.' },
} as const
export type Fact = keyof typeof FACTS

export interface Item { q: string; a: string; /** Where to correct or complete it. */ fix?: string; fact?: Fact; note?: string }
export interface Pack { id: string; name: string; intro: string; source: string; apply: string; applyText: string; steps: string[]; items: Item[]; files: { name: string; link: string }[] }

interface Known { s: Settings; site: string; issues: Issue[]; items: Article[]; board: { name: string; role: string; affiliation: string }[]; slugs: Set<string>; facts: Partial<Record<Fact, string>>; weeks: number | null; reviewed: number }
export async function known(db: D1Database, s: Settings, site: string): Promise<Known> {
  const [issues, items, board, slugs, facts, numbers] = await Promise.all([
    publishedIssues(db), articles(db, 'i.id IN (SELECT id FROM issues WHERE published_at IS NOT NULL ORDER BY volume DESC, number DESC LIMIT 4)'),
    all<{ name: string; role: string; affiliation: string }>(db, 'SELECT name, role, affiliation FROM board ORDER BY position, id'), all<{ slug: string }>(db, 'SELECT slug FROM pages WHERE published = 1'),
    all<{ key: Fact; value: string }>(db, 'SELECT key, value FROM pack_facts'),
    one<{ weeks: number | null; reviewed: number }>(db, `SELECT (SELECT AVG(julianday(published_at) - julianday(submitted_at)) / 7 FROM submissions WHERE status = 'published') AS weeks, (SELECT COUNT(DISTINCT submission_id) FROM reviews WHERE status = 'completed') AS reviewed`),
  ])
  return { s, site, issues, items, board, slugs: new Set(slugs.map((p) => p.slug)), facts: Object.fromEntries(facts.map((f) => [f.key, f.value])), weeks: numbers!.weeks, reviewed: numbers!.reviewed }
}

export const PACKS = ['issn', 'crossref', 'doaj', 'hec', 'scopus', 'wos'] as const
export type PackId = (typeof PACKS)[number]
export const PACK_NAMES: Record<PackId, string> = { issn: 'ISSN', crossref: 'Crossref membership', doaj: 'DOAJ', hec: 'HEC Pakistan', scopus: 'Scopus', wos: 'Web of Science' }

export function makePack(id: PackId, k: Known): Pack {
  const { s, site, facts, issues, items, board } = k
  const set = (q: string, a: string | undefined, fix = '/editor/settings', note?: string): Item => ({ q, a: a ?? '', fix, note })
  const page = (q: string, slug: string, note?: string): Item => ({ q, a: k.slugs.has(slug) ? `${site}/p/${slug}` : '', fix: `/editor/pages/${slug}`, note })
  const ask = (fact: Fact, q: string = FACTS[fact].label, note?: string): Item => ({ q, a: facts[fact] ?? '', fact, note })
  const fees = active(s).find((p) => p.id === 'fees')
  const latest = issues[0]
  const inLatest = latest ? items.filter((a) => a.issue.id === latest.id) : []
  const title = set('Journal title', s.name, undefined, 'It must be the same everywhere, letter by letter.')
  const home = set('Address of the homepage', site)
  const record = '/publisher/office/details'
  const country = (q = 'Country of the publisher') => set(q, s.publisher_country, record)
  const publisher = set('Publisher', s.publisher)
  const where = set('Address of the publisher', s.address?.replace(/\s*\n\s*/g, ', '))
  const mail = set('Email of the journal', s.contact_email)
  const online = set('ISSN (online)', s.issn_online, undefined, 'Must be confirmed on the ISSN Portal.'), print: Item[] = s.issn_print ? [set('ISSN (print)', s.issn_print)] : []
  const often = set('Frequency', s.frequency)
  const boardLink: Item = { q: 'Editorial board', a: board.length ? `${site}/board` : '', fix: '/editor/content', note: board.some((b) => !b.affiliation) ? 'Some members have no affiliation. All need one, with the country.' : undefined }
  const issueLink: Item = { q: 'Latest issue', a: latest ? `${site}/issues/${latest.id}` : '', fix: '/editor/issues' }
  const boardFile = { name: 'Editorial board, as a table', link: '/editor/indexing/tables/board.csv' }, articleFile = { name: 'Published articles, as a table', link: '/editor/indexing/tables/articles.csv' }, issueFile = { name: 'Published issues, as a table', link: '/editor/indexing/tables/issues.csv' }
  const charges: Item = fees ? { q: 'Author charges', a: `${[s.fees_currency, s.fees_amount].filter(Boolean).join(' ')} for each accepted article. No submission charge. Authors can ask for a waiver.`, fix: '/editor/plugins' } : { q: 'Author charges', a: 'None. The journal charges neither for submission nor for publication.', fix: '/editor/plugins' }
  const base = { items: [] as Item[], files: [] as Pack['files'] }
  switch (id) {
    case 'issn': return { ...base, id, name: 'ISSN', intro: 'The number that identifies the journal. Nearly every index needs it, so it comes first. Pakistan is not in the ISSN network’s list of national centres, so the ISSN International Centre in Paris assigns it.', source: 'https://www.issn.org/understanding-the-issn/assignment-rules/issn-the-major-principles/', apply: 'https://www.issn.org/services/requesting-an-issn/', applyText: 'Request an ISSN (choose Pakistan)',
      steps: ['Publish the first issue, with at least five articles. An online journal usually gets no number before that.', 'Check that the homepage shows the title, the publisher, the country and the editors.', 'Request the number for the online edition. A printed edition needs a second number of its own.', 'When it arrives, enter it in Settings. It then appears on every page.', 'Check it here against the ISSN Portal. Ask for corrections if the name or address differs.'],
      items: [title, home, set('Medium', 'Online'), publisher, set('Website of the publisher', s.publisher_url), where, country('Country of publication'), often, { q: 'First issue', a: issues.at(-1) ? `${site}/issues/${issues.at(-1)!.id}` : '', fix: '/editor/issues', note: 'The ISSN centre looks for a published issue.' },
        { q: 'Articles in the latest issue', a: latest ? String(inLatest.length) : '', fix: '/editor/issues', note: inLatest.length < 5 ? 'Five are the minimum for a complete issue.' : undefined }, boardLink, ask('contact'), mail, set('Telephone', s.phone), set('Languages', 'English and Urdu')],
      files: [{ name: 'Sample issue, to print or save as PDF', link: '/editor/indexing/sample' }, boardFile] }
    case 'crossref': return { ...base, id, name: 'Crossref membership', intro: 'Members can give their articles DOIs. In 2026 Pakistan is on Crossref’s list of countries whose members pay neither the membership fee nor registration fees. The list is reviewed every year, so look again before you apply.', source: 'https://www.crossref.org/gem/', apply: 'https://www.crossref.org/membership/', applyText: 'Apply for membership',
      steps: ['Get the ISSN first. This site needs one before it registers DOIs.', 'Read the membership terms. A member registers every new article, keeps the addresses up to date and links its references.', 'Apply with the answers below. Give a mailing and a billing address in Pakistan, because the free membership depends on both.', 'Crossref sends a prefix, such as 10.12345, and a user name.', 'Turn on Crossref DOIs under Plugins, enter the prefix, and store the user name and password in Cloudflare. Try its test system first.', 'Give DOIs to the articles that are already published.'],
      items: [set('Organisation', s.publisher_legal || s.publisher, record), set('Website of the organisation', s.publisher_url), where, country(), title, home, online, ...print, ask('contact', 'Main contact'), mail, ask('billing'), ask('technical'), ask('budget', undefined, 'The yearly fee outside the free programme starts at 200 US dollars.'), { q: 'Articles to register', a: issues.length ? `${items.length} in the latest ${issues.length === 1 ? 'issue' : 'issues'}, and every new one` : '', fix: '/editor/issues' }, { q: 'Page of each article', a: `${site}/article/ and its number. Each shows the full details and the PDF without sign-in.` }], files: [articleFile] }
    case 'doaj': return { ...base, id, name: 'DOAJ', intro: 'These are the questions of the DOAJ form, in its order. DOAJ rejects forms with wrong or missing answers, and a new try is then possible only after six months.', source: 'https://doaj.org/apply/guide/', apply: 'https://doaj.org/apply/', applyText: 'Apply to DOAJ',
      steps: ['Meet the checks on the Indexing page first. A new journal needs a year of publishing or ten research articles.', 'Register on doaj.org with the email address of the journal.', 'Copy the answers below into the form. Open every link once to see that it works.', 'Answer DOAJ’s questions within a month. A decision can take six months.', 'After acceptance, upload the article file from the Indexing page after each issue.'],
      items: [set('Does the journal follow DOAJ’s definition of open access?', s.licence_url ? 'Yes' : ''), page('Open access statement', 'open-access'), ask('start', 'When did the journal start to publish all content using an open license?'), title, home, ...print, online, ask('subjects', 'Up to 6 subject keywords in English'), set('Languages in which the journal accepts manuscripts', 'English, Urdu'), publisher, country('Publisher’s country'),
        set('License', s.licence_name), page('Where are the license terms?', 'open-access'), { q: 'Is the license shown in the articles?', a: 'Shown on the page of every article', note: 'Answer Yes only if the PDFs show it as well.' }, ask('copyright', 'Do authors keep the copyright and full publishing rights?'), page('Where are the copyright terms?', 'open-access', 'Check that this page states them.'),
        { q: 'Type of peer review', a: ({ double: 'Double anonymous peer review', single: 'Single anonymous peer review', open: 'Open peer review' } as Record<string, string>)[s.review_type ?? ''] ?? 'Double anonymous peer review' }, page('Peer review policy', 'peer-review'), ask('plagiarism', 'Are all submissions screened for plagiarism?'), page('Aims and scope', 'about'), boardLink, page('Instructions for authors', 'guidelines'), { q: 'Average weeks from submission to publication', a: k.weeks === null ? '' : String(Math.max(1, Math.round(k.weeks))), fix: '/editor/issues', note: 'Worked out from the published articles.' },
        charges, page('Where are the charges stated?', 'guidelines', 'The page must say so even when there are none.'), { q: 'Waivers or discounts', a: fees ? 'Yes, on request' : 'Not needed, because there are no charges' }, ask('archive', 'Long-term preservation services'), ask('repository', 'Repository policy'), { q: 'Persistent article identifiers', a: items.length && items.every((a) => a.doi) ? 'DOIs' : '', fix: '/editor/indexing/dois', note: 'Without DOIs, answer that the journal uses none.' }, ask('contact'), mail], files: [boardFile, articleFile] }
    case 'hec': return { ...base, id, name: 'HEC Pakistan, category Y', intro: 'The HEC takes applications on its own portal and only while a call is open. It charges a fee and tells applicants the exact forms at that time.', source: 'https://uoc.edu.pk/Downloads/HEC%20Journals%20and%20Publication%20Policy%202024-As%20amended%20wef%2005-11-2025.pdf', apply: 'https://www.hec.gov.pk/english/services/faculty/journals/Pages/FAQs.aspx', applyText: 'Questions and answers of the HEC',
      steps: ['Meet the checks for the HEC on the Indexing page.', 'Wait for the call for applications, and read the policy again then.', 'Collect the degrees and publication lists of the editors and the advisory board.', 'Fill in the form on the HEC’s portal with the answers and tables below.'],
      items: [title, online, ...print, home, publisher, set('Registration of the publisher', s.publisher_registration, record), country(), where, ask('contact'), mail, set('Telephone', s.phone), often, ask('funding'), page('Aims and scope', 'about'), page('Peer review policy', 'peer-review'), { q: 'Articles with a completed review on this site', a: k.reviewed ? String(k.reviewed) : '', fix: '/editor' }, page('Publication ethics', 'ethics'), page('Author guidelines', 'guidelines'), ask('plagiarism'), charges, boardLink, issueLink, { q: 'Issues published', a: issues.length ? `${issues.length}, the first on ${issues.at(-1)!.published_at!.slice(0, 10)}` : '', fix: '/editor/issues' }], files: [boardFile, articleFile, issueFile] }
    case 'scopus': return { ...base, id, name: 'Scopus', intro: 'Experts read the articles, so suggest the title only when the journal is ready. This site has not seen the questions of the form itself; the answers below cover what the Scopus rules ask for.', source: 'https://www.elsevier.com/products/scopus/content/content-policy-and-selection', apply: 'https://suggestor.step.scopus.com/', applyText: 'Suggest a title to Scopus',
      steps: ['Meet the checks for Scopus on the Indexing page, and publish on time for about two years.', 'Read some articles as a stranger would. Correct weak abstracts in later issues.', 'Suggest the title with the answers below, and keep the tracking number you are given.'],
      items: [title, online, ...print, home, publisher, country(), often, { q: 'First issue', a: day(issues.at(-1)?.published_at ?? ''), fix: '/editor/issues' }, page('Aims and scope', 'about'), page('Peer review policy', 'peer-review'), page('Publication ethics and malpractice statement', 'ethics'), boardLink, issueLink, set('Titles and abstracts in English', items.length ? 'Yes, for every article' : '', '/editor/issues'), ask('subjects', 'Subject areas'), ask('contact'), mail], files: [boardFile, articleFile, issueFile] }
    case 'wos': return { ...base, id, name: 'Web of Science', intro: 'New journals are judged by 24 quality criteria and enter the Emerging Sources Citation Index. If a journal fails the full evaluation, it must wait at least two years.', source: 'https://clarivate.com/academia-government/scientific-and-academic-research/research-discovery-and-referencing/web-of-science/web-of-science-core-collection/editorial-selection-process/journal-evaluation-process-selection-criteria/', apply: 'https://clarivate.com/academia-government/scientific-and-academic-research/research-discovery-and-referencing/web-of-science/web-of-science-core-collection/editorial-selection-process/', applyText: 'How to submit a journal',
      steps: ['Meet the checks for Web of Science on the Indexing page.', 'Put a link to this journal on the website of the publisher. Both must link to each other.', 'Submit the journal with the answers below.'],
      items: [title, online, ...print, publisher, where, set('Website of the publisher', s.publisher_url), home, { q: 'Access to the full text', a: 'Free for everyone, without sign-in' }, page('Peer review policy', 'peer-review'), ask('contact', 'Main editorial contact'), ask('technical', 'Production contact'), mail, often, page('Publication ethics', 'ethics', 'Name the guidelines followed, such as COPE, with a link.'), boardLink, page('Aims and scope', 'about'), page('Author guidelines', 'guidelines'), issueLink], files: [boardFile, articleFile] }
  }
}
export const missingIn = (p: Pack) => p.items.filter((i) => !i.a).length
/** The pack as plain text, to keep or to send to a colleague. */
export const packText = (p: Pack, date: string) => [`${p.name}: answers for the application`, `Prepared on ${date}. Check each answer before you send it.`, '', `Rules: ${p.source}`, `Apply: ${p.apply}`, '', 'STEPS', ...p.steps.map((x, i) => `${i + 1}. ${x}`), '', 'ANSWERS', ...p.items.flatMap((i) => [i.q, `  ${i.a || 'MISSING'}`, ...(i.note ? [`  Note: ${i.note}`] : []), ''])].join('\r\n')

/** One line of a table. A cell that begins like a formula gets an apostrophe, so that Excel does not run it. */
export const csvRow = (cells: (string | number | null)[]) => cells.map((x) => { const v = String(x ?? ''); return `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` }).join(',')
