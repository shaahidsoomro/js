import type { Plugin } from './types'
import { UserError } from '../types'

export const analytics: Plugin = {
  id: 'analytics', name: 'Cloudflare Web Analytics', description: 'Visitor statistics from Cloudflare. If you switch this on, mention it on the Privacy page.',
  settings: [{ key: 'analytics_token', label: 'Site token', hint: 'From Web Analytics in the Cloudflare dashboard.', check: (v) => { if (v && !/^[a-f0-9]{32}$/.test(v)) throw new UserError('The site token should be 32 letters and digits.'); return v } }],
  problems: (_env, s) => (s.analytics_token ? [] : ['Enter the site token.']),
  head: (s) => s.analytics_token && <script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon={JSON.stringify({ token: s.analytics_token })}></script>,
  csp: { script: 'https://static.cloudflareinsights.com', connect: 'https://cloudflareinsights.com' },
}
