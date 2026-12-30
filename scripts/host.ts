// What a build on Vercel or Netlify needs before the pages can be made: the tables, the keys, the plans and the demo stores.
// "npm run build" starts it before every build ("prebuild" in package.json). Anywhere else it does nothing.
import { randomBytes } from 'node:crypto'
import { appendFileSync } from 'node:fs'

const on = (v: string | undefined) => /^(1|true|yes|on)$/i.test(v ?? ''), netlify = on(process.env.NETLIFY), vercel = on(process.env.VERCEL)
const stop = (why: string) => { console.error(`\n${why}\n`); process.exit(1) }
if (netlify || vercel) {
  // Both hosts pass on the address of their database. Netlify makes one by itself; on Vercel it is added once, by hand.
  if (!process.env.DATABASE_URL && !process.env.NETLIFY_DB_URL) stop(vercel
    ? 'There is no database yet. In Vercel, open the project, then Storage, Create Database, Neon, region Singapore. Connect it to this project and deploy again.'
    : 'There is no database yet. Netlify makes one by itself for a project with @netlify/database in package.json. If it did not, open the project in Netlify, add one under Database, and deploy again.')
  // Demo pictures become files of the site itself. Photos that brands upload later go to the host's own store for files.
  process.env.UPLOAD_DIR = 'public/media'
  const { migrate } = await import('./migrate.ts'), { demoHere, drawDemo, makeDemo, nobodyReal, seedBase } = await import('./seed.ts'), { db } = await import('../src/core/db.ts'), { env } = await import('../src/core/env.ts')
  await migrate()

  // Keys that nobody set are made here, once, and kept in the database.
  const made: string[] = []
  for (const name of ['APP_SECRET', 'CRON_SECRET']) {
    if (process.env[name]) continue
    if (vercel) stop(`${name} is not set. Make one with "openssl rand -hex 32" and add it in Vercel, under Settings, Environment Variables.`)
    // Two builds at the same moment end up with the same key.
    const [key] = await db`insert into own_keys (name, value) values (${name}, ${randomBytes(32).toString('hex')}) on conflict (name) do update set name = excluded.name returning value`
    process.env[name] = key!.value; made.push(`${name}=${key!.value}`)
  }
  // Next.js reads this file while building and again when the site runs. It is never sent to a browser.
  if (made.length) { appendFileSync('.env.production', `\n${made.join('\n')}\n`); console.log(`${made.map((m) => m.split('=')[0]).join(' and ')} not set, so the platform uses keys of its own, kept in its database.`) }

  await seedBase()
  // On a borrowed address there is something to look at from the start. DEMO_DATA=0 leaves the platform empty, 1 adds the demo stores anywhere.
  const wish = process.env.DEMO_DATA, wanted = wish ? on(wish) : env.storeUrls === 'path' && (await nobodyReal())
  if (await demoHere()) await drawDemo()
  else if (wanted) { console.log('Making the demo stores, with 90 days of orders. The first build takes a few minutes longer because of this.'); await makeDemo() }
  await db.end(); console.log('Ready to build.')
}
