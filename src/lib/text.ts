import { raw } from 'hono/html'
import { locale, t } from './i18n'

export const escape = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
/** Drop control characters that XML 1.0 does not allow, then escape. */
export const xml = (s: string) => escape(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''))

export const date = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
/** Mail is always in English, whatever language the page that sends it is in. */
export const mailDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const day = (iso: string) => iso.slice(0, 10)
export const number = (n: number) => n.toLocaleString('en-GB')
export const list = (s: string, separator: RegExp = /[;,\n]/) => s.split(separator).map((x) => x.trim()).filter(Boolean)
const feeText = (s: Record<string, string>) => (s.plugin_fees === '1' && s.fees_amount
  ? `${t('Submission is free. Authors of accepted articles pay a publication fee of {fee}. The fee never influences the editorial decision.', { fee: `${s.fees_currency} ${s.fees_amount}` })} ${s.fees_waiver ?? ''}`.trim()
  : t('The journal charges no submission, review or publication fees.'))
/** Put the journal's current name where a text says {journal} or {acronym}, and the fee policy where it says {fees}. */
export const fill = (s: Record<string, string>, text: string) => text.replaceAll('{journal}', s.name ?? '').replaceAll('{acronym}', s.acronym || s.name || '').replaceAll('{fees}', feeText(s))
export const plain = (s: string) => s.replace(/^#+\s*|\*\*|\[([^\]]+)\]\([^)]+\)/gm, '$1').replace(/\s+/g, ' ').trim()

/** Only web, mail and same-site addresses may become links. */
export const safeUrl = (url: string) => (/^(https?:\/\/|mailto:|\/(?!\/))/i.test(url) ? url : null)

/** "Name | URL" lines typed in settings. */
export const links = (s: string) => list(s, /\n/).map((line) => {
  const [label = '', url = ''] = line.split('|').map((x) => x.trim())
  return { label, url: safeUrl(url) }
})

const inline = (s: string) => escape(s)
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label: string, url: string) => (safeUrl(url) ? `<a href="${url}">${label}</a>` : whole))
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')

/** Small, safe subset of Markdown: headings, lists, bold, links and paragraphs. All input is escaped first. */
export function markup(source: string) {
  const html = source.replace(/\r/g, '').split(/\n{2,}/).map((block) => {
    const text = block.trim()
    if (!text) return ''
    const heading = text.match(/^(##+)\s+(.+)$/)
    if (heading) return `<h${Math.min(heading[1]!.length, 4)}>${inline(heading[2]!)}</h${Math.min(heading[1]!.length, 4)}>`
    const lines = text.split('\n')
    if (lines.every((l) => /^[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`
    return `<p>${lines.map(inline).join('<br>')}</p>`
  })
  return raw(html.join('\n'))
}
