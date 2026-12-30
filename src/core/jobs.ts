import { db, json, type Q } from './db.ts'
import { env } from './env.ts'

export type Job = { id: number; store_id: number | null; kind: string; payload: any; attempts: number; max_attempts: number }
export type Handler = (job: Job) => Promise<void>

/** Queues work in the same transaction as the change that caused it: both happen, or neither. */
export async function enqueue(q: Q, storeId: number | null, kind: string, payload: unknown = {}, o: { at?: Date; dedupe?: string } = {}) {
  await q`insert into jobs (store_id, kind, payload, run_at, dedupe) values (${storeId}, ${kind}, ${json(payload)}, ${o.at ?? new Date()}, ${o.dedupe ?? null})
    on conflict (dedupe) where done_at is null and failed_at is null do nothing`
}

/** Says yes to one server at a time, and only when the last time was long enough ago. So timed work is never done twice, however many servers ask and however often. */
export const due = async (name: string, every: string) => (await db`insert into chores (name, at) values (${name}, now()) on conflict (name) do update set at = now() where chores.at < now() - ${every}::interval returning 1`).length > 0

/** Runs due jobs until none are left or the time budget is used. Safe to call from many servers at once. */
export async function runJobs(handlers: Record<string, Handler>, o: { budgetMs?: number; batch?: number } = {}) {
  const until = Date.now() + (o.budgetMs ?? 20_000)
  let done = 0, failed = 0
  while (Date.now() < until) {
    // At most half of the connections, so shoppers never wait for background work.
    const jobs = (await db`with pick as materialized (select id from jobs where done_at is null and failed_at is null and run_at <= now() and (locked_until is null or locked_until < now()) order by run_at limit ${o.batch ?? Math.max(2, Math.floor(env.dbPool / 2))} for update skip locked)
      update jobs j set locked_until = now() + interval '2 minutes', attempts = attempts + 1 from pick where j.id = pick.id returning j.id, j.store_id, j.kind, j.payload, j.attempts, j.max_attempts`) as unknown as Job[]
    if (!jobs.length) break
    await Promise.all(jobs.map(async (j) => {
      try {
        const h = handlers[j.kind]
        if (!h) throw new Error(`No handler for "${j.kind}"`)
        await h(j)
        await db`update jobs set done_at = now(), locked_until = null, last_error = null where id = ${j.id}`
        done++
      } catch (e: any) {
        const last = j.attempts >= j.max_attempts
        // 30 s, 1 min, 2 min, 4 min… plus a little randomness so retries do not arrive together.
        const wait = Math.round(30 * 2 ** (j.attempts - 1) * (0.8 + Math.random() * 0.4))
        await db`update jobs set locked_until = null, last_error = ${String(e?.message ?? e).slice(0, 500)}, run_at = now() + ${wait + ' seconds'}::interval, failed_at = ${last ? new Date() : null} where id = ${j.id}`
        failed++
      }
    }))
  }
  return { done, failed }
}
