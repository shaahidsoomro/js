import { type C, UserError } from '../types'
import { type Lang, lang, t } from './i18n'
import { safeUrl } from './text'

type Body = Record<string, string | File | (string | File)[]>
export const readForm = (c: C) => c.req.parseBody({ all: true }) as Promise<Body>

/** Read one text field, enforcing its limits. */
export function text(form: Body, name: string, label: string, options: { max?: number; optional?: boolean } = {}) {
  const value = form[name]
  const result = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : ''
  if (!result && !options.optional) throw new UserError(t('{field} is required.', { field: t(label) }))
  if (result.length > (options.max ?? 300)) throw new UserError(t('{field} is too long (limit {max} characters).', { field: t(label), max: options.max ?? 300 }))
  return result
}
export const strings = (form: Body, name: string) => [form[name] ?? []].flat().map((v) => (typeof v === 'string' ? v.trim() : ''))

export function email(value: string) {
  if (value.length > 254 || !/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:".]+$/.test(value)) throw new UserError(t('"{value}" is not a valid email address.', { value }))
  return value.toLowerCase()
}
export function orcid(value: string) {
  const id = value.replace(/^https?:\/\/orcid\.org\//i, '').toUpperCase()
  if (!id) return ''
  const digits = id.replace(/-/g, '')
  const total = [...digits.slice(0, 15)].reduce((sum, d) => (sum + Number(d)) * 2, 0)
  const check = (12 - (total % 11)) % 11
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(id) || digits[15] !== (check === 10 ? 'X' : String(check))) throw new UserError(t('"{value}" is not a valid ORCID iD.', { value }))
  return id
}
/** Name, affiliation, country, interests and willingness to review, in the order the database takes them. */
export function newAccount(form: Body) {
  const values = [text(form, 'given_name', 'Given name', { max: 100 }), text(form, 'family_name', 'Family name', { max: 100 }), text(form, 'affiliation', 'Affiliation', { optional: true }), country(text(form, 'country', 'Country', { optional: true })), text(form, 'interests', 'Research interests', { max: 500, optional: true }), form.reviewer === '1' ? 1 : 0] as const
  if (form.consent !== '1') throw new UserError('Please confirm that the journal may store your details.')
  return values
}
export const webUrl = (v: string) => { if (v && (!safeUrl(v) || !/^https?:/i.test(v))) throw new UserError(`"${v}" is not a valid web address.`); return v }
export function password(value: string) {
  if (value.length < 12) throw new UserError('Please choose a password of at least 12 characters.')
  if (value.length > 200) throw new UserError('Please choose a password of at most 200 characters.')
  return value
}
export function integer(value: string, label: string, min: number, max: number) {
  const n = Number(value)
  if (!/^\d+$/.test(value) || n < min || n > max) throw new UserError(`${label} must be a whole number from ${min} to ${max}.`)
  return n
}
/** Route ID, or a 404 for anything that is not a positive integer. */
export function id(c: C, name = 'id') {
  const value = c.req.param(name) ?? ''
  if (!/^[1-9]\d{0,14}$/.test(value)) throw new UserError('Page not found.', 404)
  return Number(value)
}
export const country = (value: string) => {
  if (value && !CODES.split(' ').includes(value)) throw new UserError('Please choose a country from the list.')
  return value
}
const CODES = 'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PS PA PG PY PE PH PL PT PR QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW'
const regions: Record<Lang, Intl.DisplayNames> = { en: new Intl.DisplayNames(['en'], { type: 'region' }), ur: new Intl.DisplayNames(['ur'], { type: 'region' }) }
export const countryName = (code: string) => (code ? regions[lang()].of(code) ?? code : '')
/** Options for a country list, in the reader's language. */
export const countries = () => [['', t('Not stated')] as const, ...CODES.split(' ').map((code) => [code, countryName(code)] as const).sort((a, b) => a[1].localeCompare(b[1], lang()))]
