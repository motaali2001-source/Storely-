/** Refuses to start without APP_SECRET. Self-hosted servers also run their own background work: one small request to /api/cron every minute. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { env } = await import('#core/env.ts')
  if (env.isBuild || !env.secret || !env.inProcessJobs || !env.cronSecret) return
  const run = () => fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/api/cron`, { headers: { Authorization: `Bearer ${env.cronSecret}` }, signal: AbortSignal.timeout(58_000) }).catch(() => {})
  setInterval(run, 60_000).unref()
}
