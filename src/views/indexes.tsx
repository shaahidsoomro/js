import type { FC } from 'hono/jsx'
import { t } from '../lib/i18n'
import { list } from '../lib/text'

/** Services with a logo in public/indexes.svg, recognised by name. */
const LOGOS: [RegExp, string][] = [[/google scholar/i, 'scholar'], [/scopus/i, 'scopus'], [/web of science|clarivate/i, 'clarivate'], [/semantic scholar/i, 'semantic'], [/crossref/i, 'crossref']]
export interface Service { label: string; url: string | null }
const same = (a: string) => a.trim().toLowerCase()

/**
 * The homepage's list of indexes. A logo tells readers that the service has accepted the journal, and DOAJ, Scopus
 * and others object to it before then. So planned services are named, without a logo, as what they are.
 */
export const Indexing: FC<{ accepted: Service[]; planned: string }> = ({ accepted, planned }) => {
  const known = new Set(accepted.map((x) => same(x.label)))
  const next = list(planned, /\n/).filter((x) => !known.has(same(x)))
  if (!accepted.length && !next.length) return null
  return <section class="block" id="indexing"><h2>{t('Indexing')}</h2>
    {accepted.length > 0 && <ul class="indexes">{accepted.map((x) => {
      const logo = LOGOS.find(([name]) => name.test(x.label))?.[1]
      return <li><span class="index-logo" aria-hidden="true">{logo ? <svg><use href={`/indexes.svg#${logo}`}></use></svg> : x.label.slice(0, 1)}</span>{x.url ? <a href={x.url}>{x.label}</a> : <span>{x.label}</span>}</li>
    })}</ul>}
    {next.length > 0 && <><p class="planned">{t('In preparation. These services do not index the journal yet:')}</p><ul>{next.map((x) => <li>{x}</li>)}</ul></>}</section>
}
