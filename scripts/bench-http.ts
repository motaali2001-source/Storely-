// npm run bench:http      (after npm run build and npm run bench:load)
// How many visitors and orders one server takes, on the store with 1,00,000 products.
// The load generator, the app and Postgres share this machine, so a real server does better than these numbers.
import { spawn } from 'node:child_process'
import { cpus } from 'node:os'
// @ts-expect-error it ships without types
import autocannon from 'autocannon'
import postgres from 'postgres'
import { BENCH_URL } from './bench-seed.ts'

const PORT = Number(process.env.BENCH_PORT || 3005), BASE = `http://localhost:${PORT}`, SLUG = 'big-store', SECONDS = Number(process.env.BENCH_SECONDS || 8), shop = { 'x-forwarded-host': `${SLUG}.localhost:${PORT}`, 'accept-encoding': 'gzip' }
const env = { ...process.env, DATABASE_URL: BENCH_URL, APP_URL: BASE, PLATFORM_DOMAIN: 'localhost', APP_SECRET: 'bench-secret-that-is-long-enough-to-use', CRON_SECRET: 'bench-cron', MAIL_TO_LOG: '1', JOBS_IN_PROCESS: '0', PORT: String(PORT) } as NodeJS.ProcessEnv
const app = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT)], { env, stdio: 'ignore' }); process.on('exit', () => app.kill('SIGKILL'))
for (let i = 0; i < 80 && !(await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 250))
const sql = postgres(BENCH_URL, { max: 1, types: { bigint: { to: 20, from: [20], parse: Number, serialize: String } } }), id = (await sql`select id from stores where slug = ${SLUG}`)[0]!.id as number
const items = await sql`select p.handle, v.id as v from products p join variants v on v.store_id = p.store_id and v.product_id = p.id where p.store_id = ${id} and p.status = 'active' and p.in_stock and p.price < 200000 and p.id % 89 = 0 order by p.id limit 900`
await sql`update inventory set qty = 100000 where store_id = ${id} and variant_id = any(${items.map((i) => i.v)}::bigint[])`

const get = (path: string) => fetch(BASE + path, { headers: shop }).then((r) => r.arrayBuffer())
async function load(name: string, paths: string[], connections = 50) {
  for (const p of paths) await get(p)
  const r = await autocannon({ url: BASE, connections, duration: SECONDS, headers: shop, requests: paths.map((path) => ({ path })) } as any)
  console.log(`${name.padEnd(46)} ${Math.round(r.requests.average).toLocaleString('en-IN').padStart(7)} a second   half within ${String(r.latency.p50).padStart(4)} ms   99% within ${String(r.latency.p99).padStart(4)} ms   ${r.non2xx + r.errors} failed`)
}
const one = await fetch(BASE + '/', { headers: { ...shop, 'accept-encoding': 'br' } }), size = Number(one.headers.get('content-length')) || (await one.arrayBuffer()).byteLength
console.log(`${cpus().length} cores shared by the app, Postgres and the visitors. Home page: ${Math.round(size / 1024)} KB of HTML.\n`)
await load('Home page', ['/'])
await load('Collection pages', ['/c/all', '/c/all/2', '/c/sarees', '/c/silk', '/c/under-999'])
await load('200 product pages', items.slice(0, 200).map((i) => `/p/${i.handle}`))
await load('Filtered and sorted lists, straight from Postgres', ['/c/all?f.Size=M&f.Colour=Teal', '/c/all?sort=price&stock=1', '/c/sarees?f.Colour=Rose&sort=-price', '/c/all?brand=Mati&min=500&max=2000'], 10)
await load('Search box suggestions', ['rose silk', 'indigo kur', 'sherwani', 'teal saree', 'khadi', 'maroon vel', 'linen shirt', 'zari'].map((q) => `/api/store/${SLUG}/suggest?q=${encodeURIComponent(q)}`), 10)

// Orders: every buyer fills a bag and checks out, all of them at once.
const post = (op: string, body: unknown) => fetch(`${BASE}/api/store/${SLUG}/${op}`, { method: 'POST', headers: { ...shop, 'content-type': 'application/json', 'x-real-ip': `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}` }, body: JSON.stringify(body) }).then((r) => r.json() as any)
const until = Date.now() + SECONDS * 1000, took: number[] = []; let n = 0, bad = 0
await Promise.all(Array.from({ length: 12 }, async () => {
  while (Date.now() < until) {
    const k = n++, bag = [{ v: items[k % items.length]!.v, q: 1 }, { v: items[(k * 7 + 1) % items.length]!.v, q: 1 }], { token } = await post('bag', { items: bag }), t = performance.now()
    const r = await post('order', { items: bag, token, name: 'Load Test', phone: `97${String(10000000 + k)}`, address: { line1: '12 Station Road', city: 'Panskura', state: 'West Bengal', pincode: '721139' }, payment: 'cod', place: { pincode: '721139' } })
    if (r.next) took.push(performance.now() - t); else { bad++; if (bad < 4) console.log('  ', r) }
  }
}))
took.sort((a, b) => a - b); const at = (p: number) => Math.round(took[Math.floor(took.length * p)] ?? 0)
console.log(`${'Orders placed, two items each'.padEnd(46)} ${Math.round(took.length / SECONDS).toLocaleString('en-IN').padStart(7)} a second   half within ${String(at(0.5)).padStart(4)} ms   99% within ${String(at(0.99)).padStart(4)} ms   ${bad} failed`)
const [hot] = await sql`select n_tup_upd as all, n_tup_hot_upd as hot from pg_stat_user_tables where relname = 'products'`; if (process.env.VERBOSE) console.log(hot)
await sql.end(); app.kill(); process.exit(0)
