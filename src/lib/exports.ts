import type { Article, Notice, Settings } from '../types'
import { firstPage, lastPage } from './cite'
import { list, xml } from './text'

const el = (name: string, value: string | number | undefined | null, attributes = '') => (value ? `<${name}${attributes}>${xml(String(value))}</${name}>` : '')
const paragraphs = (text: string, tag = 'p') => text.split(/\n+/).filter((p) => p.trim()).map((p) => el(tag, p.trim())).join('')
const other = (a: Article) => (a.language === 'ur' ? 'en' : 'ur')
/** Affiliations without repetition, and which one each author has. */
const places = (a: Article) => {
  const found: { name: string; country: string; ror: string }[] = []
  const of = a.authors.map((x) => {
    if (!x.affiliation) return -1
    const at = found.findIndex((p) => p.name === x.affiliation && p.country === x.country && p.ror === x.ror)
    return at >= 0 ? at : found.push({ name: x.affiliation, country: x.country, ror: x.ror }) - 1
  })
  return { found, of }
}
const kind = (section: string) => (/book review/i.test(section) ? 'book-review' : /review article/i.test(section) ? 'review-article' : /article/i.test(section) ? 'research-article' : 'other')

/** The record of one article in JATS Journal Publishing 1.1, https://jats.nlm.nih.gov/publishing/1.1/. The text itself is in the PDF. */
export function jats(a: Article, s: Settings, notices: Notice[], base: string) {
  const url = `${base}/article/${a.id}`
  const [year, month, date] = a.published_at!.slice(0, 10).split('-')
  const { found, of } = places(a)
  const refs = list(a.refs, /\n/)
  const country = (code: string) => (code ? `<country country="${xml(code)}">${xml(new Intl.DisplayNames('en', { type: 'region' }).of(code) ?? code)}</country>` : '')
  const statements = [['conflict', a.conflicts, 'Conflicts of interest'], ['other', a.ethics, 'Ethical approval and consent'], ['other', a.ai_use, 'Use of AI tools']] as const
  const notes = statements.filter(([, text]) => text).map(([type, text, label]) => `<fn fn-type="${type}">${el('p', `${label}: ${text.replace(/\s+/g, ' ')}`)}</fn>`).join('')
  const back = [
    notes && `<fn-group>${notes}</fn-group>`,
    a.data_access && `<sec sec-type="data-availability"><title>Data availability</title>${paragraphs(a.data_access)}</sec>`,
    ...notices.map((n) => `<notes notes-type="${n.kind}"><title>${{ correction: 'Correction', concern: 'Expression of concern', retraction: 'Retraction' }[n.kind]}, ${n.created_at.slice(0, 10)}</title>${paragraphs(n.body)}</notes>`),
    refs.length && `<ref-list><title>References</title>${refs.map((r, i) => `<ref id="r${i + 1}">${el('mixed-citation', r)}</ref>`).join('')}</ref-list>`,
  ].filter(Boolean).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Publishing DTD v1.1 20151215//EN" "https://jats.nlm.nih.gov/publishing/1.1/JATS-journalpublishing1.dtd">
<article xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ali="http://www.niso.org/schemas/ali/1.0/" article-type="${kind(a.section)}" dtd-version="1.1" xml:lang="${a.language}">
<front><journal-meta>${el('journal-id', s.acronym || s.name, ' journal-id-type="publisher-id"')}<journal-title-group>${el('journal-title', s.name)}${el('abbrev-journal-title', s.acronym)}</journal-title-group>${el('issn', s.issn_online, ' pub-type="epub"')}${el('issn', s.issn_print, ' pub-type="ppub"')}${s.publisher ? `<publisher>${el('publisher-name', s.publisher)}</publisher>` : ''}</journal-meta>
<article-meta>${el('article-id', a.id, ' pub-id-type="publisher-id"')}${el('article-id', a.doi, ' pub-id-type="doi"')}<article-categories><subj-group subj-group-type="heading">${el('subject', a.section)}</subj-group></article-categories>
<title-group>${el('article-title', a.title)}${a.title_alt ? `<trans-title-group xml:lang="${other(a)}">${el('trans-title', a.title_alt)}</trans-title-group>` : ''}</title-group>
<contrib-group>${a.authors.map((x, i) => `<contrib contrib-type="author">${el('contrib-id', x.orcid && `https://orcid.org/${x.orcid}`, ' contrib-id-type="orcid"')}<name>${el('surname', x.family_name)}${el('given-names', x.given_name)}</name>${of[i]! >= 0 ? `<xref ref-type="aff" rid="aff${of[i]! + 1}"/>` : ''}</contrib>`).join('')}</contrib-group>
${found.map((p, i) => `<aff id="aff${i + 1}">${p.ror ? `<institution-wrap>${el('institution', p.name)}${el('institution-id', `https://ror.org/${p.ror}`, ' institution-id-type="ROR"')}</institution-wrap>` : el('institution', p.name)}${country(p.country)}</aff>`).join('')}
<pub-date date-type="pub" publication-format="electronic" iso-8601-date="${year}-${month}-${date}"><day>${date}</day><month>${month}</month><year>${year}</year></pub-date>${el('volume', a.issue.volume)}${el('issue', a.issue.number)}${el('fpage', firstPage(a.pages))}${el('lpage', lastPage(a.pages))}
${s.licence_url ? `<permissions><ali:free_to_read/><license license-type="open-access" xlink:href="${xml(s.licence_url)}">${el('ali:license_ref', s.licence_url)}${el('license-p', `This article is published under the ${s.licence_name || 'licence'} licence.`)}</license></permissions>` : ''}
<self-uri xlink:href="${xml(url)}"/>${a.galley ? `<self-uri content-type="pdf" xlink:href="${xml(url)}/pdf"/>` : ''}
<abstract>${paragraphs(a.abstract)}</abstract>${a.abstract_alt ? `<trans-abstract xml:lang="${other(a)}">${paragraphs(a.abstract_alt)}</trans-abstract>` : ''}
${a.keywords ? `<kwd-group kwd-group-type="author">${list(a.keywords).map((k) => el('kwd', k)).join('')}</kwd-group>` : ''}${a.funding ? `<funding-group>${el('funding-statement', a.funding.replace(/\s+/g, ' '))}</funding-group>` : ''}</article-meta></front>
${back ? `<back>${back}</back>\n` : ''}</article>`
}

const LANGUAGE = { en: 'eng', ur: 'urd' }
/** DOAJ keeps no more than this many keywords. */
const KEYWORDS = 6
/** Articles in the format that DOAJ accepts for upload, https://doaj.org/docs/xml/ */
export const doaj = (items: Article[], s: Settings, base: string) => `<?xml version="1.0" encoding="UTF-8"?>
<records>${items.map((a) => {
    const { found, of } = places(a)
    const language = (l: 'en' | 'ur') => ` language="${LANGUAGE[l]}"`
    return `<record>${el('language', LANGUAGE[a.language])}${el('publisher', s.publisher)}${el('journalTitle', s.name)}${el('issn', s.issn_print)}${el('eissn', s.issn_online)}${el('publicationDate', a.published_at!.slice(0, 10))}${el('volume', a.issue.volume)}${el('issue', a.issue.number)}${el('startPage', firstPage(a.pages))}${el('endPage', lastPage(a.pages))}${el('doi', a.doi)}${el('publisherRecordId', a.id)}${el('documentType', a.section)}${el('title', a.title, language(a.language))}${el('title', a.title_alt, language(other(a)))}<authors>${a.authors.map((x, i) => `<author>${el('name', `${x.given_name} ${x.family_name}`)}${of[i]! >= 0 ? `<affiliationId>${of[i]! + 1}</affiliationId>` : ''}${el('orcid_id', x.orcid && `https://orcid.org/${x.orcid}`)}</author>`).join('')}</authors>${found.length ? `<affiliationsList>${found.map((p, i) => el('affiliationName', p.name, ` affiliationId="${i + 1}"`)).join('')}</affiliationsList>` : ''}${el('abstract', a.abstract, language(a.language))}${el('abstract', a.abstract_alt, language(other(a)))}<fullTextUrl format="html">${xml(`${base}/article/${a.id}`)}</fullTextUrl>${a.keywords ? `<keywords${language(a.language)}>${list(a.keywords).slice(0, KEYWORDS).map((k) => el('keyword', k)).join('')}</keywords>` : ''}${a.refs ? `<references>${list(a.refs, /\n/).map((r) => el('reference', r)).join('')}</references>` : ''}</record>`
  }).join('\n')}</records>`
