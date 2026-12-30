// Called by the server itself every minute, by Vercel Cron as often as vercel.json says, or by netlify/functions/timed.mjs.
import { same } from '#core/crypto.ts'
import { env } from '#core/env.ts'
import { handlers, tick } from '#core/handlers.ts'
import { runJobs } from '#core/jobs.ts'
import { purgeProducts } from '#web/cache.ts'
export const maxDuration = 60
export async function GET(req: Request) {
  if (!env.cronSecret || !same(req.headers.get('authorization'), `Bearer ${env.cronSecret}`)) return new Response('Refused', { status: 401 })
  await tick()
  return Response.json(await runJobs(handlers(purgeProducts), { budgetMs: 45_000 }))
}
