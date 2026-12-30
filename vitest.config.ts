import { defineConfig } from 'vitest/config'
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://storely:storely@127.0.0.1:5432/storely_test'
process.env.DATABASE_URL = DATABASE_URL
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], globalSetup: ['tests/setup.ts'], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000, env: { DATABASE_URL, DB_POOL: '24', PLATFORM_DOMAIN: 'storely.test', APP_URL: 'http://storely.test:3000' } },
})
