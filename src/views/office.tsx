import type { FC, PropsWithChildren } from 'hono/jsx'
import type { C } from '../types'
import { me } from '../lib/auth'
import { Page } from './ui'

/** The frame of every page in the editorial office. */
export const Office: FC<PropsWithChildren<{ c: C; title: string }>> = ({ c, title, children }) => {
  const tabs: [string, string][] = [['/editor', 'Submissions'], ['/editor/issues', 'Issues'], ['/editor/content', 'Content'], ['/editor/letters', 'Letters'], ['/editor/indexing', 'Indexing'], ...(me(c).is_admin ? [['/editor/users', 'People'], ['/editor/emails', 'Emails'], ['/editor/plugins', 'Plugins'], ['/editor/settings', 'Settings'], ['/editor/health', 'Setup and health']] as [string, string][] : [])]
  const current = tabs.findLast(([p]) => c.req.path === p || c.req.path.startsWith(`${p}/`))?.[0]
  return <Page c={c} title={title}><nav class="tabs" aria-label="Editorial office">{tabs.map(([p, l]) => <a href={p} aria-current={p === current ? 'page' : undefined}>{l}</a>)}</nav>{children}</Page>
}

export interface Task { title: string; text: string; link: string; action: string; urgent?: boolean }
/** What needs a person today: one thing and one button on each card. */
export const Tasks: FC<{ tasks: Task[] }> = ({ tasks }) => <section class="tasks-area" aria-labelledby="tasks"><h2 id="tasks">Needs your attention</h2>
  {tasks.length ? <ul class="tasks">{tasks.map((x) => <li class={x.urgent ? 'urgent' : undefined}><h3>{x.title}</h3><p>{x.text}</p><a class="button" href={x.link}>{x.action}<span class="sr">: {x.title}</span></a></li>)}</ul> : <p class="muted">Nothing is waiting for you.</p>}</section>
