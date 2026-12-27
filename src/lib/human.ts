import { type C, type Env, UserError } from '../types'

/** Cloudflare Turnstile: tells people from programs on the forms that send email to an address someone types. */
export const TURNSTILE = 'https://challenges.cloudflare.com'
export const checksPeople = (env: Env) => !!env.TURNSTILE_SITE_KEY && !!env.TURNSTILE_SECRET

export async function mustBeHuman(c: C, form: Record<string, unknown>) {
  if (!checksPeople(c.env)) return
  const token = form['cf-turnstile-response']
  if (typeof token !== 'string' || !token || token.length > 2048) throw new UserError('The security check is not finished. Please wait a few seconds and try again.', 403)
  const ip = c.req.header('cf-connecting-ip')
  const answer = await fetch(`${TURNSTILE}/turnstile/v0/siteverify`, { method: 'POST', body: new URLSearchParams({ secret: c.env.TURNSTILE_SECRET!, response: token, ...(ip && { remoteip: ip }) }), signal: AbortSignal.timeout(10_000) })
    .then((r) => r.json<{ success: boolean; 'error-codes'?: string[] }>()).catch((e) => { console.error(e); return null })
  if (answer?.success) return
  const codes = answer?.['error-codes'] ?? []
  if (codes.some((x) => /secret/.test(x))) console.error(`Turnstile: ${codes.join()}`)
  throw new UserError('The security check did not succeed. Please try again. If this keeps happening, write to the editorial office.', 403)
}
