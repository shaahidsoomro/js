import type { Hono } from 'hono'
import type { Child } from 'hono/jsx'
import type { Step } from '../lib/undo'
import type { App, Article, C, Env, Review, Settings, Submission, User } from '../types'

export interface PluginSetting { key: string; label: string; hint?: string; rows?: number; checkbox?: boolean; required?: boolean; check?: (value: string) => string }

/**
 * A feature that administrators can switch on and configure. Every hook is optional and runs only
 * while the plugin is on. Hooks that return statements join the transaction of the event itself.
 * Setting keys must start with the plugin's id and an underscore.
 */
export interface Plugin {
  id: string
  name: string
  description: string
  settings: PluginSetting[]
  /** What still stops it from working, shown to administrators. */
  problems?(env: Env, s: Settings): string[]
  /** Pages and form targets. Reachable only while the plugin is on. */
  routes?: Hono<App>

  // Events
  /** `undo` is the key of the decision, which can be taken back for a while. Give it to every message sent here. */
  accepted?(c: C, s: Submission, submitter: User, undo: string): D1PreparedStatement[]
  /** What to take back when an acceptance is undone. */
  unaccepted?(c: C, s: Submission): Step[]
  published?(c: C, articles: { id: number; volume: number; number: number; year: number }[]): D1PreparedStatement[]
  changed?(c: C, submission: number): D1PreparedStatement[]
  /** Reasons why some of these submissions cannot be published yet, by number. */
  blocks?(db: D1Database, items: Submission[]): Promise<Map<number, string>>
  /** Runs every five minutes and after each successful form. */
  tick?(env: Env, s: Settings): Promise<void>

  // Places in the pages
  footer?(s: Settings): Child
  head?(s: Settings): Child
  facts?(s: Settings): [string, string][]
  articleAside?(c: C, a: Article): Promise<Child>
  authorPanel?(c: C, s: Submission): Promise<Child>
  /** On the page of the person who writes this review. */
  reviewPanel?(c: C, r: Review): Promise<Child>
  editorPanel?(c: C, s: Submission): Promise<Child>
  /** Extra sources for the content security policy. */
  csp?: { script?: string; connect?: string }
}
