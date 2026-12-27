// What the public ISSN Portal says about a number. Its robots.txt allows these pages, one request at a time.
import type { Settings } from '../types'

export interface IssnResult { state: 'good' | 'bad' | 'act'; title: string; notes: string[] }
const decode = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(quot|apos|lt|gt);/g, (_, n: string) => ({ quot: '"', apos: "'", lt: '<', gt: '>' })[n]!).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
/** A title without the medium in brackets, the full stop, capitals and accents. */
const bare = (title: string) => title.replace(/\s*\((online|print|en ligne|imprimé|[^()]*\.\s*(online|print))\)\s*$/i, '').normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, 'and').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? ''
export const portal = (issn: string) => `https://portal.issn.org/resource/ISSN/${issn}`

export class PortalError extends Error {}
export async function askPortal(issn: string, medium: 'Online' | 'Print', s: Settings): Promise<IssnResult> {
  let r: Response
  try { r = await fetch(portal(issn), { headers: { 'user-agent': 'journal-issn-check/1.0' }, signal: AbortSignal.timeout(20_000) }) } catch { throw new PortalError('The ISSN Portal did not answer. Please try again later.') }
  if (r.status === 404) return { state: 'bad', title: '', notes: ['The ISSN Portal does not know this number. A new number appears there only after the ISSN centre has seen the first issue.'] }
  if (!r.ok) throw new PortalError(`The ISSN Portal answered with status ${r.status}. Please try again later, or open the record yourself.`)
  return readRecord(await r.text(), issn, medium, s)
}
export function readRecord(html: string, issn: string, medium: 'Online' | 'Print', s: Settings): IssnResult {
  const title = decode(html.match(/<title>\s*ISSN\s+[\dX-]+\s+-\s+([^<]*)<\/title>/)?.[1] ?? '')
  const field = (key: string) => [...html.matchAll(new RegExp(`data-key="${key}">([\\s\\S]*?)</(?:dd|li)>`, 'g'))].map((m) => m[1]!)
  if (!title || !field('issn').some((x) => decode(x) === issn)) throw new PortalError('The ISSN Portal answered in a form this site does not know. Please open the record yourself.')
  const bad: string[] = [], act: string[] = []
  if (!/data-category="reg"/.test(html)) act.push('The record is not confirmed yet. DOAJ and Web of Science need a confirmed number.')
  if (bare(title) !== bare(s.name ?? '')) bad.push(`The Portal knows it as “${title}”, but the journal is called “${s.name}” here. Indexes refuse a journal whose name differs.`)
  const kind = decode(field('medium')[0] ?? '')
  if (kind && kind.toLowerCase() !== medium.toLowerCase()) bad.push(`The number is for the ${kind.toLowerCase()} edition, but it is entered here as the ${medium.toLowerCase()} one.`)
  if (medium === 'Online' && s.site_url) {
    const links = field('resource-link').flatMap((x) => x.match(/href="([^"]*)"/)?.[1] ?? [])
    const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }
    if (!links.some((l) => host(decode(l)) === host(s.site_url!))) act.push(links.length ? `The record links to ${links.map((l) => host(decode(l))).filter(Boolean).slice(0, 2).join(' and ')}, not to this site. Ask the ISSN centre to correct the address.` : 'The record has no web address. Ask the ISSN centre to add this site.')
  }
  return { state: bad.length ? 'bad' : act.length ? 'act' : 'good', title, notes: bad.length || act.length ? [...bad, ...act] : ['The number is confirmed, and the name, edition and address agree with this site.'] }
}
