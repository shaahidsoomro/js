import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => ({
  plugins: [cloudflareTest({
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: { bindings: { MIGRATIONS: await readD1Migrations('./migrations'), SETUP_TOKEN: 'test-setup-token', GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'test-secret' } },
  })],
  test: { include: ['test/*.test.ts'] },
}))
