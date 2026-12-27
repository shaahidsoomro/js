import type { Settings } from '../types'
import { analytics } from './analytics'
import { crossref } from './crossref'
import { fees } from './fees'
import { orcid } from './orcid'
import { related } from './related'
import { social } from './social'
import type { Plugin } from './types'

/** To add a plugin, write a file in this folder and list it here. */
export const PLUGINS: Plugin[] = [crossref, orcid, fees, social, related, analytics]
export const active = (s: Settings) => PLUGINS.filter((p) => s[`plugin_${p.id}`] === '1')
