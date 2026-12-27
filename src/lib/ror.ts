// The Research Organization Registry gives every university and institute one number, https://ror.org
import { UserError } from '../types'
import { t } from './i18n'

const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz'
/** A ROR ID without its address. The last two digits check the rest (ISO 7064). */
export function ror(value: string) {
  const id = value.trim().replace(/^https?:\/\/(www\.)?ror\.org\//i, '').replace(/^ror\.org\//i, '').toLowerCase()
  if (!id) return ''
  const n = [...id.slice(0, 7)].reduce((sum, d) => sum * 32 + LETTERS.indexOf(d), 0)
  if (!/^0[0-9a-hj-km-np-tv-z]{6}\d{2}$/.test(id) || 98 - ((n * 100) % 97) !== Number(id.slice(7))) throw new UserError(t('"{value}" is not a valid ROR ID.', { value }))
  return id
}
export interface Place { id: string; name: string; country: string; town: string }
interface Record_ { id: string; names: { value: string; types: string[] }[]; locations?: { geonames_details?: { name?: string; country_code?: string } }[] }
/** Look up an organization by name. Only the typed name is sent. */
export async function findPlaces(q: string): Promise<Place[]> {
  let items: Record_[]
  try {
    const r = await fetch(`https://api.ror.org/v2/organizations?${new URLSearchParams({ query: q })}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6000) })
    if (!r.ok) throw new Error(`Status ${r.status}`)
    items = (await r.json<{ items?: Record_[] }>()).items ?? []
  } catch (e) {
    console.error(e)
    throw new UserError('The registry of organizations did not answer. Please type the name yourself, or try again later.', 503)
  }
  return items.slice(0, 6).map((x) => {
    const at = x.locations?.[0]?.geonames_details
    return { id: x.id.split('/').pop()!, name: (x.names.find((n) => n.types.includes('ror_display')) ?? x.names[0])?.value ?? '', country: at?.country_code ?? '', town: at?.name ?? '' }
  }).filter((p) => p.name)
}
