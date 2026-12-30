// Timed work on Netlify: reminders, planned campaigns, orders nobody paid for, nightly cleaning. How often it runs is set in
// netlify.toml. Between two runs, visitors keep the clock going (passBy in src/web/action.ts).
import { readFileSync } from 'node:fs'
/** The key from the settings, or the one the build made because nobody set any (scripts/host.ts). netlify.toml puts that file beside this function. */
const key = () => { try { return process.env.CRON_SECRET || /^CRON_SECRET=(.+)$/m.exec(readFileSync('.env.production', 'utf8'))?.[1] } catch { return '' } }
export default async () => {
  const site = (process.env.APP_URL || process.env.URL).replace(/^http:(?!\/\/localhost)/, 'https:')
  const r = await fetch(`${site}/api/cron`, { headers: { Authorization: `Bearer ${key()}` }, signal: AbortSignal.timeout(27_000), redirect: 'manual' }).catch((e) => ({ status: 0, text: async () => String(e) }))
  if (r.status === 200) console.log('Timed work done:', (await r.text()).slice(0, 200))
  else if ([301, 302, 303, 307, 401, 403].includes(r.status)) console.log(`${site} did not let its own scheduler in (${r.status}). Is the project still private? Make it public in Netlify: Project configuration, General, Visitor access.`)
  else console.log('Timed work did not finish in time or failed:', r.status, (await r.text()).slice(0, 300))
}
