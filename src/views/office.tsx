import type { FC, PropsWithChildren } from 'hono/jsx'
import type { C } from '../types'
import { me } from '../lib/auth'
import { t } from '../lib/i18n'
import { Page } from './ui'

/** The screens of the editorial office. Simple mode shows the first kind only; every screen still opens from the search or a link. */
export const screens = (c: C): { link: string; name: string; everyday: boolean }[] => {
  const admin = !!me(c).is_admin
  return [
    { link: '/editor', name: 'Submissions', everyday: true }, { link: '/editor/issues', name: 'Issues', everyday: true }, { link: '/editor/content', name: 'Content', everyday: true },
    { link: '/editor/reviewers', name: 'Reviewers', everyday: true }, { link: '/editor/cases', name: 'Integrity', everyday: true }, { link: '/editor/integrity', name: 'Integrity report', everyday: false }, { link: '/editor/letters', name: 'Letters', everyday: false }, { link: '/editor/review-form', name: 'Review form', everyday: false }, { link: '/editor/indexing', name: 'Indexing', everyday: false },
    ...(admin ? [{ link: '/editor/users', name: 'People', everyday: true }, { link: '/editor/logos', name: 'Logos', everyday: false }, { link: '/editor/certificates', name: 'Certificates', everyday: false }, { link: '/editor/emails', name: 'Emails', everyday: false }, { link: '/editor/plugins', name: 'Plugins', everyday: false }, { link: '/editor/settings', name: 'Settings', everyday: false }, { link: '/editor/log', name: 'Activity log', everyday: false }, { link: '/editor/health', name: 'Setup and health', everyday: true }] : []),
    ...(admin || me(c).is_publisher ? [{ link: '/publisher/office', name: 'Publisher', everyday: true }] : []),
    { link: '/editor/trash', name: 'Undo and trash', everyday: true },
  ]
}
const within = (path: string, link: string) => path === link || path.startsWith(`${link}/`)

/** Where the papers are: one number for each stage. With links in the editorial office, without them for the publisher. */
export const Flow: FC<{ items: { name: string; n: number; link?: string }[]; label: string }> = ({ items, label }) => <ol class="flow" aria-label={label}>{items.map((x) => {
  const inner = <><strong>{x.n}</strong><span>{x.name}</span></>
  return <li class={x.n ? undefined : 'none'}>{x.link && x.n ? <a href={x.link}>{inner}</a> : <div>{inner}</div>}</li>
})}</ol>

/** The frame of every page in the editorial office. */
export const Office: FC<PropsWithChildren<{ c: C; title: string }>> = ({ c, title, children }) => {
  const advanced = !!me(c).advanced
  const path = c.req.path
  const current = screens(c).findLast((x) => within(path, x.link))?.link
  // The screen someone is on always has its tab
  const tabs = screens(c).filter((x) => advanced || x.everyday || x.link === current)
  return <Page c={c} title={title}><div class="office-top">
    <form action="/editor/search" class="find" role="search"><label class="sr" for="find">Search submissions, people, issues and settings</label><input id="find" name="q" type="search" maxlength={100} value={path === '/editor/search' ? c.req.query('q') : undefined} placeholder="Find a submission, person, issue or setting" /><button class="button">Find</button></form>
    <form method="post" action="/editor/mode" class="switch modes" role="group" aria-label="Screens"><button name="mode" value="simple" aria-pressed={advanced ? 'false' : 'true'}>Simple</button><button name="mode" value="advanced" aria-pressed={advanced ? 'true' : 'false'}>Advanced</button></form></div>
    <nav class="tabs" aria-label="Editorial office">{tabs.map((x) => <a href={x.link} aria-current={x.link === current ? 'page' : undefined}>{x.name}</a>)}</nav>{children}</Page>
}

/** Something rarely needed: open in Advanced mode, one click away in Simple mode. */
export const Rare: FC<PropsWithChildren<{ c: C; label: string; open?: boolean }>> = ({ c, label, open, children }) => (me(c).advanced ? <>{children}</> : <details open={open}><summary>{label}</summary><div class="space">{children}</div></details>)

export interface Task { title: string; text: string; link: string; action: string; urgent?: boolean }
/** What needs a person today: one thing and one button on each card. */
export const Tasks: FC<{ tasks: Task[] }> = ({ tasks }) => <section class="tasks-area" aria-labelledby="tasks"><h2 id="tasks">{t('Needs your attention')}</h2>
  {tasks.length ? <ul class="tasks">{tasks.map((x) => <li class={x.urgent ? 'urgent' : undefined}><h3>{x.title}</h3><p dir="auto">{x.text}</p><a class="button" href={x.link}>{x.action}<span class="sr">: {x.title}</span></a></li>)}</ul> : <p class="panel muted">{t('Nothing is waiting for you.')}</p>}</section>

/** The page of a long list that the address asks for. */
export const pageOf = (c: C) => Math.min(Math.max(Math.floor(Number(c.req.query('page'))) || 1, 1), 1000)
/** Says how much of a long list is shown, and leads to the rest. `link` ends with ? or &. */
export const Pager: FC<{ page: number; size: number; total: number; link: string }> = ({ page, size, total, link }) => (total > size || page > 1 ? <nav class="row space" aria-label="Pages of this list">
  <p class="muted">{total ? `${(page - 1) * size + 1} to ${Math.min(page * size, total)} of ${total}` : 'Nothing on this page.'}</p>{page > 1 && <a class="button quiet" href={`${link}page=${page - 1}`}>Previous page</a>}{page * size < total && <a class="button quiet" href={`${link}page=${page + 1}`}>Next page</a>}</nav> : null)
