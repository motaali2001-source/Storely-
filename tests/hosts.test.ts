import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest'
import { db, tenant } from '#core/db.ts'
import { handlers } from '#core/handlers.ts'
import { due } from '#core/jobs.ts'
import { placeOrder } from '#core/orders.ts'
import { updateStore } from '#core/stores.ts'
import { addProduct, makeStore, order, variantId } from './helpers.ts'

const DATABASE_URL = process.env.DATABASE_URL!
/** The settings as a server that starts now would read them. */
const settings = async (vars: Record<string, string>) => {
  vi.resetModules()
  for (const [k, v] of Object.entries({ APP_URL: '', PLATFORM_DOMAIN: '', DATABASE_URL: '', DB_POOL: '', ...vars })) vi.stubEnv(k, v)
  return (await import('#core/env.ts')).env
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.doUnmock('node:dns'); vi.resetModules() })
afterAll(() => db.end())

describe('running on Netlify', () => {
  const lent = { NETLIFY: 'true', URL: 'http://storely-saas.netlify.app', NETLIFY_DB_URL: 'postgres://someone@neon.example/db' }

  test('its address, its database and its photo store are used without typing anything in', async () => {
    const e = await settings(lent)
    expect(e).toMatchObject({ host: 'netlify', appUrl: 'https://storely-saas.netlify.app', platformDomain: 'storely-saas.netlify.app', storeUrls: 'path', cnameTarget: 'storely-saas.netlify.app', databaseUrl: lent.NETLIFY_DB_URL, naps: true, inProcessJobs: false })
    expect(e.media.blobs).toBe('netlify')
  })
  test('with a domain of your own, every store gets its own address', async () => {
    expect(await settings({ ...lent, URL: 'https://www.brandly.example', SITE_NAME: 'storely-saas' })).toMatchObject({ appUrl: 'https://www.brandly.example', platformDomain: 'brandly.example', storeUrls: 'host', cnameTarget: 'storely-saas.netlify.app' })
  })
  test('the assistant never spends Netlify credits, unless the owner says so', async () => {
    const theirs = { ...lent, ANTHROPIC_API_KEY: 'theirs', ANTHROPIC_BASE_URL: 'https://storely-saas.netlify.app/.netlify/ai' }
    expect((await settings(theirs)).ai.key).toBe('')
    expect((await settings({ ...theirs, NETLIFY_AI: '1' })).ai.key).toBe('theirs')
    expect((await settings({ ...lent, ANTHROPIC_API_KEY: 'ours', ANTHROPIC_BASE_URL: '' })).ai.key).toBe('ours')
  })
  test('Vercel gives its address and its photo store the same way', async () => {
    const there = { VERCEL: '1', VERCEL_PROJECT_PRODUCTION_URL: 'storely-saas.vercel.app', BLOB_READ_WRITE_TOKEN: 'given', DATABASE_URL }, e = await settings(there)
    expect(e).toMatchObject({ host: 'vercel', appUrl: 'https://storely-saas.vercel.app', platformDomain: 'storely-saas.vercel.app', storeUrls: 'path', cnameTarget: 'cname.vercel-dns.com', serverIp: '76.76.21.21', naps: true, inProcessJobs: false }); expect(e.media.blobs).toBe('vercel')
    expect(await settings({ ...there, VERCEL_PROJECT_PRODUCTION_URL: 'www.brandly.example' })).toMatchObject({ appUrl: 'https://www.brandly.example', platformDomain: 'brandly.example', storeUrls: 'host' })
    expect((await settings({ ...there, BLOB_READ_WRITE_TOKEN: '' })).media.blobs).toBe('')
  })
  test('a server of your own notices nothing of all this', async () => {
    expect(await settings({ APP_URL: 'https://brandly.example', PLATFORM_DOMAIN: 'brandly.example', NETLIFY: '' })).toMatchObject({ host: '', storeUrls: 'host', naps: false, inProcessJobs: true, dbPool: 10 })
  })

  test('a brand’s own domain takes over only when Netlify answers for it', async () => {
    const { store } = await makeStore('Address'), host = `www.${store.slug}.in`; let live = false, proof = ''
    vi.doMock('node:dns', async (real) => ({ ...(await real<object>()), promises: { resolveTxt: async () => [[proof]], resolveCname: async () => ['storely-saas.netlify.app'], resolve4: async () => ['75.2.60.5'] } }))
    vi.stubGlobal('fetch', async () => (live ? Response.json({ ok: true }) : new Response('Not found', { status: 404 })))
    await settings({ ...lent, DATABASE_URL }); const { addDomain, checkDomain, SWITCH_ON } = await import('#core/domains.ts'), { needsHand } = await import('#core/platform.ts')
    const told = async () => (await needsHand(2000)).find((s) => s.id === store.id)?.why ?? []
    proof = 'something else'; expect((await addDomain(store, host)).status).toBe('pending'); expect((await checkDomain(host))!.last_error).toMatch(/different value/); expect((await told()).join()).not.toContain(host)
    proof = (await db`select verify_token from domains where hostname = ${host}`)[0]!.verify_token
    expect(await checkDomain(host)).toMatchObject({ status: 'pending', last_error: SWITCH_ON }); expect((await told())[0]).toBe(`${host} is ready. Add it in Netlify, under Domain management`)
    live = true; expect(await checkDomain(host)).toMatchObject({ status: 'active', is_primary: true, last_error: null }); expect((await told()).join()).not.toContain(host)
  })
  test('a build that was given no keys makes its own, once, where no store can read them', async () => {
    const { store } = await makeStore('Curious'), at = mkdtempSync(join(tmpdir(), 'netlify-')), script = resolve('scripts/host.ts'), plans = (await db`select id from plans`).map((p) => p.id as string)
    const build = (more: object = {}) => execFileSync('node', [script], { cwd: at, encoding: 'utf8', env: { NODE_ENV: 'test', PATH: process.env.PATH, NETLIFY: 'true', URL: lent.URL, NETLIFY_DB_URL: DATABASE_URL, DEMO_DATA: '0', ...more } }), keys = () => { const f = readFileSync(join(at, '.env.production'), 'utf8'); rmSync(join(at, '.env.production')); return f }
    try {
      const said = build(), first = keys(); expect(first).toMatch(/^APP_SECRET=[0-9a-f]{64}\nCRON_SECRET=[0-9a-f]{64}$/m); expect(said).not.toContain(first.trim().split('=')[1]!.slice(0, 20)); expect(said).toMatch(/for the first time: https:\/\/storely-saas\.netlify\.app\/start\//)
      build(); expect(keys()).toBe(first)
      build({ APP_SECRET: 'a'.repeat(64) }); expect(keys()).toMatch(/^\nCRON_SECRET=\w+\n$/)
      await expect(tenant(store.id, (q) => q`select * from own_keys`)).rejects.toThrow(/permission denied/)
    } finally { rmSync(at, { recursive: true }); await db`delete from plans where id in ('start', 'grow', 'scale') and not id = any(${plans})` } // the other tests bring plans of their own
  })
  test('a server that wakes up takes new connections, because the old ones died while it slept', async () => {
    const g = globalThis as any, mine = g.__storelyDb; g.__storelyDb = undefined
    await settings({ ...lent, DATABASE_URL, DB_POOL: '1' })
    const { db: woken } = await import('#core/db.ts'), line = async () => (await woken`select pg_backend_pid() as pid`)[0]!.pid
    try {
      const before = await line(); expect(await line()).toBe(before)
      const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + 26_000)
      const after = await line(); expect(after).not.toBe(before); expect(await line()).toBe(after)
    } finally { await woken.end(); g.__storelyDb = mine }
  })
})

test('timed work is done once, however many servers ask for it at the same moment', async () => {
  const name = `test-${Date.now()}`, ask = async () => (await Promise.all(Array.from({ length: 12 }, () => due(name, '1 hour')))).filter(Boolean).length
  expect(await ask()).toBe(1); expect(await ask()).toBe(0)
  await db`update chores set at = now() - interval '61 minutes' where name = ${name}`
  expect(await ask()).toBe(1)
})

test('the button in an email to the shop carries the full address', async () => {
  vi.stubEnv('MAIL_TO_LOG', '1')
  const { store, outletId } = await makeStore('Letters'), { id } = await addProduct(store, outletId)
  await updateStore(store.id, { email: 'owner@example.com' })
  const { order: o } = await placeOrder(store, await order(store, [{ v: await variantId(store, id), q: 1 }]))
  await handlers().notify!({ id: 0, store_id: store.id, kind: 'notify', payload: { orderId: o.id, event: 'merchant_new' }, attempts: 1, max_attempts: 5 })
  const [j] = await db`select payload from jobs where store_id = ${store.id} and kind = 'mail.send' and payload ->> 'to' = 'owner@example.com'`
  expect(j!.payload.button.href).toBe(`http://storely.test:3000/admin/${store.slug}/orders/${o.number}`)
})
