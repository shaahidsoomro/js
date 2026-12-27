import { type C } from '../types'
import { googleOn } from '../lib/google'
import { countries } from '../lib/form'
import { checksPeople, TURNSTILE } from '../lib/human'
import { lang, t } from '../lib/i18n'
import { Check, Field } from './ui'

/** Google's button, with its own colours as its rules ask, and the line that leads to the form below it. */
export const WithGoogle = ({ c, label, next = '' }: { c: C; label: string; next?: string }) => googleOn(c.env) ? <>
  <a class="button google" href={`/login/google${next ? `?next=${encodeURIComponent(next)}` : ''}`}><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" /></svg>{label}</a>
  <p class="or">{t('or')}</p></> : null

export const Names = ({ given, family }: { given?: string; family?: string }) => <div class="pair"><Field label={t('Given name')} name="given_name" value={given} max={100} autocomplete="given-name" /><Field label={t('Family name')} name="family_name" value={family} max={100} autocomplete="family-name" /></div>

/** Cloudflare's check for people. Usually it finishes by itself, and sometimes it asks for one click. */
export const Human = ({ c }: { c: C }) => {
  if (!checksPeople(c.env)) return null
  c.set('human', true)
  return <><div class="cf-turnstile" data-sitekey={c.env.TURNSTILE_SITE_KEY} data-language={lang()} data-size="flexible"></div><noscript><p class="warning">{t('Please turn on JavaScript in your browser. The security check needs it.')}</p></noscript><script src={`${TURNSTILE}/turnstile/v0/api.js`} defer></script></>
}

/** What a new account asks for besides the name and the way to sign in. */
export const NewAccount = ({ c }: { c: C }) => <>
  <Field label={t('Affiliation')} name="affiliation" max={300} optional autocomplete="organization" /><Field label={t('Country')} name="country" options={countries()} optional autocomplete="country" />
  <Check name="reviewer" label={t('I am willing to review submissions')} /><Field label={t('Research interests')} name="interests" max={500} optional />
  <Check name="consent" required label={<>{t('I agree that the journal may store these details to manage submissions and reviews.')}{c.get('pages').some((p) => p.slug === 'privacy') && <>{' '}<a href="/p/privacy">{t('Privacy statement')}</a></>}</>} />
  <Human c={c} /><button class="button">{t('Create account')}</button></>
