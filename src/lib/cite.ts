import { day } from './text'
import type { Article, Author, Settings } from '../types'

export const STYLES = { apa: 'APA', chicago: 'Chicago', harvard: 'Harvard', ieee: 'IEEE', mla: 'MLA', vancouver: 'Vancouver' } as const
export type Style = keyof typeof STYLES

const initials = (a: Author, dot = '. ') => a.given_name.split(/[\s.]+/).filter(Boolean).map((n) => n.split('-').map((p) => p[0]!.toUpperCase()).join('-') + dot).join('').trim()
const join = (names: string[], last: string, comma = true) =>
  names.length < 2 ? names.join('') : names.length === 2 ? `${names[0]}${last}${names[1]}` : `${names.slice(0, -1).join(', ')}${comma ? ',' : ''}${last}${names.at(-1)}`
const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`)

export function cite(a: Article, s: Settings, style: Style, url: string) {
  const { volume, number, year } = a.issue
  const link = a.doi ? `https://doi.org/${a.doi}` : url
  const pages = a.pages.replace(/-/g, '–')
  const title = a.title.replace(/\.$/, '')
  const p = (before: string) => (pages ? before + pages : '')
  const inverted = a.authors.map((x) => `${x.family_name}, ${initials(x)}`)
  const month = new Date(a.published_at!).toLocaleDateString('en-GB', { month: 'short', timeZone: 'Asia/Karachi' })
  switch (style) {
    case 'apa': {
      const names = inverted.length > 20 ? `${inverted.slice(0, 19).join(', ')}, … ${inverted.at(-1)}` : inverted.length === 2 ? inverted.join(', & ') : join(inverted, ' & ')
      return `${names} (${year}). ${end(title)} ${s.name}, ${volume}(${number})${p(', ')}. ${link}`
    }
    case 'chicago': {
      const names = a.authors.map((x, i) => (i ? `${x.given_name} ${x.family_name}` : `${x.family_name}, ${x.given_name}`))
      return `${end(names.length === 2 ? names.join(', and ') : join(names, ' and '))} ${year}. “${end(title)}” ${s.name} ${volume} (${number})${p(': ')}. ${link}.`
    }
    case 'harvard': {
      const names = a.authors.map((x) => `${x.family_name}, ${initials(x, '.')}`)
      return `${names.length > 3 ? `${names[0]} et al.` : join(names, ' and ', false)} (${year}) ‘${title}’, ${s.name}, ${volume}(${number})${p(', pp. ')}. Available at: ${link}.`
    }
    case 'ieee': {
      const names = a.authors.map((x) => `${initials(x)} ${x.family_name}`)
      return `${names.length > 6 ? `${names[0]} et al.` : join(names, ' and ')}, “${title},” ${s.name}, vol. ${volume}, no. ${number}${p(', pp. ')}, ${month}. ${year}, ${a.doi ? `doi: ${a.doi}` : link}.`
    }
    case 'mla': {
      const first = a.authors[0]
      const lead = first ? `${first.family_name}, ${first.given_name}` : ''
      const second = a.authors[1]
      const names = a.authors.length > 2 ? `${lead}, et al.` : second ? `${lead}, and ${second.given_name} ${second.family_name}` : lead
      return `${end(names)} “${end(title)}” ${s.name}, vol. ${volume}, no. ${number}, ${year}${p(', pp. ')}. ${link}.`
    }
    case 'vancouver': {
      const names = a.authors.map((x) => `${x.family_name} ${initials(x, '')}`.replace(/-/g, ''))
      return `${names.length > 6 ? `${names.slice(0, 6).join(', ')}, et al` : names.join(', ')}. ${end(title)} ${s.name}. ${year};${volume}(${number})${p(':')}. ${a.doi ? `doi:${a.doi}` : `Available from: ${link}`}`
    }
  }
}

const line = (s: string) => s.replace(/\s+/g, ' ').trim()
const [firstPage, lastPage] = [(p: string) => p.split(/[-–]/)[0]?.trim() ?? '', (p: string) => p.split(/[-–]/)[1]?.trim() ?? '']
export { firstPage, lastPage }

export function ris(a: Article, s: Settings, url: string) {
  const rows: [string, string][] = [['TY', 'JOUR'], ...a.authors.map((x) => ['AU', `${x.family_name}, ${x.given_name}`] as [string, string]),
    ['TI', a.title], ['JO', s.name ?? ''], ['VL', String(a.issue.volume)], ['IS', String(a.issue.number)], ['SP', firstPage(a.pages)], ['EP', lastPage(a.pages)],
    ['PY', String(a.issue.year)], ['DA', day(a.published_at!).replace(/-/g, '/')], ['SN', s.issn_online || s.issn_print || ''], ['PB', s.publisher ?? ''], ['DO', a.doi], ['UR', url], ['AB', a.abstract],
    ...a.keywords.split(/[;,\n]/).map((k) => ['KW', k] as [string, string])]
  return [...rows.filter(([, v]) => line(v)).map(([k, v]) => `${k}  - ${line(v)}`), 'ER  - ', ''].join('\r\n')
}

export function bibtex(a: Article, s: Settings, url: string) {
  const special: Record<string, string> = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }
  const tex = (v: string) => line(v).replace(/[\\{}%&#$_~^]/g, (ch) => special[ch] ?? `\\${ch}`)
  const key = `${(a.authors[0]?.family_name ?? 'article').normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase() || 'article'}${a.issue.year}_${a.id}`
  const fields: [string, string][] = [['title', `{${tex(a.title)}}`], ['author', a.authors.map((x) => `${tex(x.family_name)}, ${tex(x.given_name)}`).join(' and ')], ['journal', tex(s.name ?? '')],
    ['volume', String(a.issue.volume)], ['number', String(a.issue.number)], ['pages', a.pages.replace(/[-–]/, '--')], ['year', String(a.issue.year)], ['doi', a.doi], ['url', url]]
  return `@article{${key},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}\n`
}
