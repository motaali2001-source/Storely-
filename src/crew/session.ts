import 'server-only'
import { cache } from 'react'
import { read, UserError } from '#core/db.ts'
import type { Outlet } from '#core/types.ts'
import { getStore, type PublicStore } from '#web/data.ts'
import { whoIs } from '#web/session.ts'

export type Rider = { id: number; name: string; phone: string; vehicle: string; fee: number; online: boolean; lat: number | null; lng: number | null }
export type SellerMe = { store: PublicStore; me: Outlet; actor: string }
export type RiderMe = { store: PublicStore; me: Rider; actor: string }
/** The shop behind this phone. Removed shops lose access at once, because every request looks again. */
export const seller = cache(async (slug: string): Promise<SellerMe | null> => {
  const store = await getStore(slug), s = store && (await whoIs('seller', store.id))
  if (!s) return null
  const [[me]] = await read(store.id, (q) => [q<Outlet[]>`select * from outlets where store_id = ${store.id} and id = ${s.subject_id} and active`])
  return me ? { store, me, actor: me.name } : null
})
export const rider = cache(async (slug: string): Promise<RiderMe | null> => {
  const store = await getStore(slug), s = store && (await whoIs('rider', store.id))
  if (!s) return null
  const [[me]] = await read(store.id, (q) => [q<Rider[]>`select id, name, phone, vehicle, fee, online, lat, lng from riders where store_id = ${store.id} and id = ${s.subject_id} and status = 'active'`])
  return me ? { store, me, actor: me.name } : null
})
export const must = async <T,>(p: Promise<T | null>): Promise<T> => { const x = await p; if (!x) throw new UserError('You have been signed out. Open the app again and sign in.'); return x }
