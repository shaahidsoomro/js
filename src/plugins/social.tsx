import type { Plugin } from './types'
import { webUrl } from '../lib/form'

const SITES = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['linkedin', 'LinkedIn'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['x', 'X']] as const
export const social: Plugin = {
  id: 'social', name: 'Social profiles', description: 'Links to the publisher’s profiles at the foot of every page.',
  settings: SITES.map(([key, label]) => ({ key: `social_${key}`, label: `${label} address`, check: webUrl })),
  footer: (s) => <ul class="social bare" aria-label="Social profiles">{SITES.filter(([k]) => s[`social_${k}`]).map(([k, label]) => <li><a href={s[`social_${k}`]} rel="me noopener">{label}</a></li>)}</ul>,
}
