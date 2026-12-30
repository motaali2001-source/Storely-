'use server'
// A store asks us for help, and reads our news. Works even when the plan has ended: that is when people need help most.
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { limit } from '#core/auth.ts'
import { UserError } from '#core/db.ts'
import { ownPhotos } from '#core/images.ts'
import { askUs, closeNews, endTicket, readTicket, replyTicket } from '#core/platform.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { staff } from '#web/session.ts'

/** The owner sees every conversation of the store; everyone else sees the ones they started. */
const mine = async (slug: string, id: number) => { const s = await staff(slug), t = await readTicket(id, s.store.id); if (!t || !(s.can('settings') || t.user_id === s.user.id)) throw new UserError('This conversation is gone.'); return { s, t } }
export async function askHelp(slug: string, _: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const s = await staff(slug); await limit(`help:${s.store.id}:${s.user.id}`, 10, 3600)
    const id = await askUs(s.store, s.user, { subject: str(f, 'subject'), body: str(f, 'body'), urgent: flag(f, 'urgent'), images: ownPhotos(s.store.id, str(f, 'images')) }); to = `/admin/${slug}/help/${id}`
  })
  if (to) redirect(to)
  return r
}
export async function replyHelp(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const { s } = await mine(slug, id); await limit(`help:${s.store.id}:${s.user.id}`, 40, 3600); await replyTicket(id, { fromUs: false, userId: s.user.id, name: s.user.name, storeId: s.store.id }, str(f, 'body'), { images: ownPhotos(s.store.id, str(f, 'images')) }); kick(); refresh(); return 'Sent' })
}
export async function endHelp(slug: string, id: number, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const { s } = await mine(slug, id), n = int(f, 'stars'); await endTicket(id, s.store.id, n >= 1 && n <= 5 ? n : null); refresh(); return n ? 'Thank you' : 'Marked as solved' })
}
export async function newsRead(slug: string, id: number) { const s = await staff(slug); await closeNews(id, s.user.id); refresh() }
