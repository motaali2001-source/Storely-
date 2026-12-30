import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync } from 'node:fs'
import postgres from 'postgres'
import { env } from './env.ts'

const types = {
  // Ids and paise totals stay far below 2^53, so plain numbers are safe and much nicer to work with.
  bigint: { to: 20, from: [20], parse: Number, serialize: String },
  numeric: { to: 1700, from: [1700], parse: Number, serialize: String },
}
type Types = { bigint: number; numeric: number }
export type Q = postgres.ISql<Types>
export type Tx = postgres.TransactionSql<Types>

const make = () =>
  postgres(env.databaseUrl, {
    types, max: env.dbPool, idle_timeout: 30, connect_timeout: 15, max_lifetime: 60 * 30,
    onnotice: () => {},
    connection: { application_name: 'storely' },
    // `npm run bench:indexes` records every query the app really sends, then asks Postgres how it ran each one.
    ...(process.env.QUERY_LOG ? { debug: (c: number, text: string, params: unknown[]) => appendFileSync(process.env.QUERY_LOG!, JSON.stringify([c, text, params.map((p: any) => (p && typeof p === 'object' && 'type' in p && 'value' in p ? p.value : p))]) + '\n') } : {}),
  }) as unknown as postgres.Sql<Types>

const g = globalThis as unknown as { __storelyDb?: { sql: postgres.Sql<Types>; at: number } }
/** After a nap (see env.naps) the old connections are dead, but do not know it yet. The first query then gets new ones. */
const live = () => {
  const c = (g.__storelyDb ??= { sql: make(), at: Date.now() }), now = Date.now()
  if (env.naps && now - c.at > 25_000) { const old = c.sql; c.sql = make(); void old.end({ timeout: 60 }).catch(() => {}) }
  c.at = now; return c.sql
}

// Set while a request holds a connection. If it then waits for a second connection, or for another company's server,
// a busy minute can leave every connection waiting for the next one, and the whole site stands still.
const holding = new AsyncLocalStorage<true>(), strict = !env.prod || process.env.DB_STRICT === '1'
export function mustNotHold(what: string) {
  if (!holding.getStore()) return
  const e = new Error(`${what} inside tenant(). Use the q you were given, or do this before or after.`)
  if (strict) throw e
  console.error('[db]', e)
}

/**
 * Platform-level access: host lookup, sign-up, super admin, the job queue.
 * It is NOT limited to one store. Anything a merchant or shopper triggers belongs in tenant() or read().
 */
export const db = new Proxy((() => {}) as unknown as postgres.Sql<Types>, {
  apply(_, self, args) { if (Array.isArray(args[0]) && 'raw' in args[0]) mustNotHold('A query on db'); return Reflect.apply(live() as any, self, args) },
  get(_, k) { if (k === 'begin' || k === 'batch' || k === 'unsafe') mustNotHold(`db.${k}()`); return Reflect.get(live(), k) },
})

const scope = (q: Q, storeId: number) =>
  // The time limits free the connection if a request ever gets stuck halfway.
  q`select set_config('role', 'storely_app', true), set_config('app.store_id', ${String(storeId)}, true), set_config('statement_timeout', '30s', true), set_config('idle_in_transaction_session_timeout', '20s', true)`

/** A transaction that can only see and change one store. Postgres enforces it, not our WHERE clauses. */
export async function tenant<T>(storeId: number, fn: (q: Tx) => Promise<T>): Promise<T> {
  if (!Number.isSafeInteger(storeId) || storeId <= 0) throw new Error('tenant() needs a store id')
  return (await db.begin((q) => holding.run(true, async () => {
    await scope(q, storeId)
    return fn(q)
  }))) as T
}

/** Several reads for one store in a single network round trip. */
export async function read<const T extends readonly postgres.PendingQuery<any>[]>(
  storeId: number, build: (q: Q) => T,
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  if (!Number.isSafeInteger(storeId) || storeId <= 0) throw new Error('read() needs a store id')
  const [, ...rows] = (await db.batch([scope(db, storeId), ...build(db)] as any)) as any[]
  return rows as any
}

export const json = (v: unknown) => db.json(v as postgres.JSONValue)
export const isUnique = (e: unknown, constraint?: string) =>
  (e as any)?.code === '23505' && (!constraint || (e as any).constraint_name === constraint)

/** Errors whose message is written for the person using the screen. */
export class UserError extends Error {
  field?: string
  constructor(message: string, field?: string) { super(message); this.name = 'UserError'; this.field = field }
}
