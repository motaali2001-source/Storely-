import 'server-only'
import { unstable_rethrow } from 'next/navigation'
import { after } from 'next/server'
import { UserError } from '#core/db.ts'
import { env } from '#core/env.ts'
import { handlers, tick } from '#core/handlers.ts'
import { runJobs } from '#core/jobs.ts'
import { purgeProducts } from './cache.ts'

export type State = { ok?: string; error?: string; field?: string; at?: number; data?: any }
/** Turns the errors people can fix into form messages, and hides the rest behind one honest sentence. */
export async function attempt(fn: () => Promise<string | State | void>): Promise<State> {
  try {
    const r = await fn()
    return { at: Date.now(), ...(typeof r === 'string' ? { ok: r } : r) }
  } catch (e) {
    unstable_rethrow(e)
    if (e instanceof UserError) return { error: e.message, field: e.field, at: Date.now() }
    console.error('[action]', e)
    return { error: 'Something went wrong on our side and nothing was saved. Try again.', at: Date.now() }
  }
}
/** Starts background work right after the response is sent, instead of waiting for the next minute's run. */
export const kick = () => after(async () => { try { if (env.naps) await tick(); await runJobs(handlers(purgeProducts), { budgetMs: 8000 }) } catch (e) { console.error('[jobs]', e) } })
let looked = 0
/** Where no scheduler comes every minute, visitors keep the clock going: at most once a minute, after they have their page. */
export const passBy = () => { if (env.naps && Date.now() - looked > 60_000) { looked = Date.now(); kick() } }
export const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
export const flag = (f: FormData, k: string) => ['on', '1', 'true'].includes(String(f.get(k) ?? ''))
export const int = (f: FormData, k: string, d = 0) => { const n = Number(f.get(k)); return Number.isFinite(n) && f.get(k) !== '' ? Math.round(n) : d }
