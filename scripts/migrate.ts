// Applies db/migrations/*.sql in order, once each, inside a transaction. --reset wipes the database first.
import { readdirSync, readFileSync } from 'node:fs'
import postgres from 'postgres'
import { env } from '../src/core/env.ts'

export async function migrate(url = env.databaseUrl, { reset = false, log = console.log } = {}) {
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    if (reset) await sql.unsafe('drop schema public cascade; create schema public; grant usage on schema public to public;')
    // The lock ends with its transaction. So servers that start together wait for each other, also behind a connection pooler.
    const locked = <T>(fn: (q: postgres.TransactionSql) => Promise<T>) => sql.begin(async (q) => { await q`select pg_advisory_xact_lock(721139)`; return fn(q) })
    await locked((q) => q`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`)
    const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name))
    for (const name of readdirSync(new URL('../db/migrations', import.meta.url)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue
      const mine = await locked(async (q) => {
        if ((await q`select 1 from schema_migrations where name = ${name}`).length) return false
        await q.unsafe(readFileSync(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8'))
        await q`insert into schema_migrations (name) values (${name})`; return true
      })
      if (mine) log(`applied ${name}`)
    }
    await locked((q) => q.unsafe('grant usage on schema public to storely_app; grant usage on all sequences in schema public to storely_app;'))
  } finally { await sql.end() }
}

if (import.meta.main) {
  await migrate(undefined, { reset: process.argv.includes('--reset') })
  console.log('Database is up to date.')
}
