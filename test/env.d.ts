declare namespace Cloudflare {
  interface Env extends Omit<import('../src/types').Env, never> { MIGRATIONS: import('cloudflare:test').D1Migration[] }
  interface GlobalProps { mainModule: typeof import('../src/index') }
}
