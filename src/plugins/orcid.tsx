import { day } from '../lib/text'
import { Hono } from 'hono'
import type { Plugin } from './types'
import { type App, type C, type Env, type Review, type Settings, UserError } from '../types'
import { origin } from '../lib/access'
import { me, sameSecret, sessionProof, signedIn } from '../lib/auth'
import { logEvent, one, run } from '../lib/db'
import { id } from '../lib/form'
import { t } from '../lib/i18n'
import { ror } from '../lib/ror'

const site = (s: Settings) => (s.orcid_sandbox === '1' ? 'sandbox.orcid.org' : 'orcid.org')
const back = (c: C) => `${origin(c)}/orcid/return`
const problems = (env: Env, s: Settings) => [
  ...(env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET ? [] : ['Add the ORCID_CLIENT_ID and ORCID_CLIENT_SECRET secrets in Cloudflare. ORCID gives them to its member organizations only.']),
  ...(s.issn_online || s.issn_print ? [] : ['Enter an ISSN under Settings. ORCID needs one to name the journal.']),
  ...(s.orcid_ror ? [] : ['Enter the ROR ID of the publisher.']), ...(s.orcid_city ? [] : ['Enter the city of the publisher.']),
  ...(s.orcid_sandbox === '1' ? ['Test system is on, so credit does not reach real ORCID records.'] : []),
]
const ready = (env: Env, s: Settings) => problems(env, { ...s, orcid_sandbox: '' }).length === 0

/** What ORCID shows: that this person reviewed for the journal in this year. Neither the paper nor its title is sent. */
export const credit = (s: Settings, r: Pick<Review, 'id' | 'completed_at'>) => ({
  'reviewer-role': 'reviewer', 'review-type': 'review',
  'review-identifiers': { 'external-id': [{ 'external-id-type': 'source-work-id', 'external-id-value': `${s.acronym || 'journal'}-review-${r.id}`, 'external-id-relationship': 'self' }] },
  'review-completion-date': { year: { value: day(r.completed_at!).slice(0, 4) } },
  'review-group-id': `issn:${s.issn_online || s.issn_print}`,
  'convening-organization': { name: s.publisher, address: { city: s.orcid_city, country: 'PK' }, 'disambiguated-organization': { 'disambiguated-organization-identifier': `https://ror.org/${s.orcid_ror}`, 'disambiguation-source': 'ROR' } },
})
/** A finished review of this person, once the journal has decided on that round. */
const creditable = (c: C, review: number) => one<Review>(c.env.DB, "SELECT r.* FROM reviews r WHERE r.id = ? AND r.reviewer_id = ? AND r.status = 'completed' AND r.orcid_code = '' AND EXISTS (SELECT 1 FROM decisions d WHERE d.submission_id = r.submission_id AND d.round = r.round)", review, me(c).id)

const routes = new Hono<App>()
routes.use('/orcid/*', signedIn)
routes.get('/orcid/add/:id', async (c) => {
  const s = c.get('settings')
  const r = await creditable(c, id(c))
  if (!r || !ready(c.env, s)) throw new UserError('This review cannot be added to ORCID now.', 409)
  return c.redirect(`https://${site(s)}/oauth/authorize?${new URLSearchParams({ client_id: c.env.ORCID_CLIENT_ID!, response_type: 'code', scope: '/activities/update', redirect_uri: back(c), state: `${r.id}.${await sessionProof(c, `orcid:${r.id}`)}` })}`)
})
routes.get('/orcid/return', async (c) => {
  const s = c.get('settings')
  const [review = '', proof = ''] = (c.req.query('state') ?? '').split('.')
  if (!/^\d{1,15}$/.test(review) || !(await sameSecret(proof, await sessionProof(c, `orcid:${review}`)))) throw new UserError('This request was refused. Please reload the page and try again.', 403)
  const code = c.req.query('code')
  if (!code) throw new UserError('Nothing was added, because ORCID did not get your permission.')
  const r = await creditable(c, Number(review))
  if (!r || !ready(c.env, s)) throw new UserError('This review cannot be added to ORCID now.', 409)
  const failed = (why: unknown) => { console.error('ORCID', why); return new UserError('ORCID did not accept the credit. Please try again later, or write to the editorial office.', 503) }
  let token: { access_token?: string; orcid?: string }
  let answer: Response
  try {
    const reply = await fetch(`https://${site(s)}/oauth/token`, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams({ client_id: c.env.ORCID_CLIENT_ID!, client_secret: c.env.ORCID_CLIENT_SECRET!, grant_type: 'authorization_code', code, redirect_uri: back(c) }), signal: AbortSignal.timeout(15_000) })
    token = await reply.json()
  } catch (e) { throw failed(e) }
  if (!token.access_token || !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(token.orcid ?? '')) throw failed('no token')
  // The profile may name another record, for example when two people share a computer
  const known = me(c).orcid
  if (known && known !== token.orcid) throw new UserError('You signed in to another ORCID record than the one in your profile. Nothing was added.', 409)
  try {
    // The permission is used once and not kept
    answer = await fetch(`https://api.${site(s)}/v3.0/${token.orcid}/peer-review`, { method: 'POST', headers: { authorization: `Bearer ${token.access_token}`, 'content-type': 'application/vnd.orcid+json', accept: 'application/json' }, body: JSON.stringify(credit(s, r)), signal: AbortSignal.timeout(15_000) })
  } catch (e) { throw failed(e) }
  // 409: the same credit is there already
  if (answer.status !== 201 && answer.status !== 409) throw failed(`${answer.status} ${(await answer.text()).slice(0, 300)}`)
  await run(c.env.DB, 'UPDATE reviews SET orcid_code = ? WHERE id = ?', answer.headers.get('location')?.split('/').pop() || 'added', r.id)
  await c.env.DB.batch([c.env.DB.prepare("UPDATE users SET orcid = ? WHERE id = ? AND orcid = ''").bind(token.orcid!, me(c).id), logEvent(c.env.DB, r.submission_id, me(c).id, 'Review credited in ORCID')])
  return c.redirect(`/reviews/${r.id}?ok=orcid`)
})

export const orcid: Plugin = {
  id: 'orcid', name: 'ORCID credit for reviewers', description: 'Lets reviewers add a finished review to their ORCID record, once the decision is made. The record shows the journal and the year, never the paper.',
  settings: [
    { key: 'orcid_ror', label: 'ROR ID of the publisher', required: true, hint: 'From ror.org. An organization that is not listed can ask to be added there, free of charge.', check: ror },
    { key: 'orcid_city', label: 'City of the publisher', required: true, hint: 'For example Islamabad' },
    { key: 'orcid_sandbox', label: 'Use ORCID’s test system', checkbox: true },
  ],
  problems, routes,
  async reviewPanel(c, r) {
    if (r.status !== 'completed') return null
    if (r.orcid_code) return <section class="panel"><h2>ORCID</h2><p>{t('This review is in your ORCID record.')}</p></section>
    if (!ready(c.env, c.get('settings')) || !(await creditable(c, r.id))) return null
    return <section class="panel"><h2>ORCID</h2><p>{t('Add this review to your ORCID record. It will show the journal and the year, not the paper.')}</p><p><a class="button" href={`/orcid/add/${r.id}`}>{t('Add to my ORCID record')}</a></p></section>
  },
}
