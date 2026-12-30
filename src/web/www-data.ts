import 'server-only'
import { cacheLife, cacheTag } from 'next/cache'
import { env } from '#core/env.ts'
import { PLATFORM, platform } from '#core/platform.ts'
/** How long the trial is and whether anyone may open a store. Saved settings show at once. */
export async function signUp() {
  'use cache'; cacheTag('platform')
  try { const { signup, trialDays, closed } = await platform(); cacheLife('hours'); return { signup, trialDays, closed } } catch (e) { if (!env.isBuild) throw e; cacheLife({ stale: 60, revalidate: 1, expire: 86400 }); return { signup: PLATFORM.signup, trialDays: PLATFORM.trialDays, closed: PLATFORM.closed } }
}
