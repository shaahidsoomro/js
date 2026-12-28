import { AsyncLocalStorage } from 'node:async_hooks'
import { UR } from './ur'

export type Lang = 'en' | 'ur'
export const LANGS: Record<Lang, string> = { en: 'English', ur: 'اردو' }
const current = new AsyncLocalStorage<Lang>()

export const withLang = <T>(lang: Lang, work: () => T) => current.run(lang, work)
export const lang = (): Lang => current.getStore() ?? 'en'

/** The text in the reader's language. Keys are the English text; {name} marks a value. */
export function t(text: string, values: Record<string, string | number> = {}) {
  const found = lang() === 'ur' ? UR[text] ?? text : text
  return found.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole))
}
/** Dates and names in the reader's language, always with Western digits. */
export const locale = () => (lang() === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB')
/** What the office wrote in Urdu if there is any, otherwise the site's own translation. */
export const both = (text: string, urdu = '') => (lang() === 'ur' && urdu) || t(text)
