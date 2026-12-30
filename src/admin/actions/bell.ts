'use server'
import { headers } from 'next/headers'
import { tenant } from '#core/db.ts'
import { noticesFor, seenAll, type Notice } from '#core/notices.ts'
import { dropSub, saveSub } from '#core/push.ts'
import { attempt, type State } from '#web/action.ts'
import { staff } from '#web/session.ts'

/** Opens the bell. What is shown counts as seen. */
export async function bellList(slug: string): Promise<Notice[]> { const s = await staff(slug), list = await noticesFor(s.store.id, s.user.id, s.can); await tenant(s.store.id, (q) => seenAll(q, s.store.id, s.user.id)); return list }
export async function bellOn(slug: string, sub: unknown): Promise<State> { return attempt(async () => { const s = await staff(slug); await saveSub('user', s.user.id, null, sub, (await headers()).get('user-agent')); return 'You will hear about new orders on this device' }) }
export async function bellOff(slug: string, endpoint: string): Promise<State> { return attempt(async () => { const s = await staff(slug); await dropSub('user', s.user.id, String(endpoint)) }) }
