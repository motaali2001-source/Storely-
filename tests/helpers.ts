import { db, tenant } from '#core/db.ts'
import { createUser } from '#core/auth.ts'
import { saveProduct, type ProductInput } from '#core/catalog.ts'
import type { PlaceInput } from '#core/orders.ts'
import { createStore, storeById } from '#core/stores.ts'
import { token } from '#core/crypto.ts'
import type { Store } from '#core/types.ts'

let n = 0
export async function makeStore(name = 'Test Shop') {
  await db`insert into plans (id, name, position) values ('pro', 'Pro', 1) on conflict do nothing`
  const u = await createUser({ email: `u${++n}-${token(4)}@example.com`, name: 'Owner', password: 'correct horse battery' })
  const s = await createStore({ ownerId: u.id, name: `${name} ${n} ${token(3).replace(/[-_]/g, 'a')}` })
  const [o] = await db`select id from outlets where store_id = ${s.id}`
  return { store: (await storeById(s.id))!, user: u, outletId: o!.id as number }
}
export const addProduct = (store: Store, outletId: number, over: Partial<ProductInput> & { stock?: number; price?: number } = {}) =>
  tenant(store.id, (q) => saveProduct(q, store.id, { title: 'Cotton kurta', status: 'active', variants: [{ price: over.price ?? 99900, stock: { [outletId]: over.stock ?? 10 } }], ...over }, null, 'test'))
export const variantId = async (store: Store, productId: number, i = 0) => (await db`select id from variants where store_id = ${store.id} and product_id = ${productId} order by position`)[i]!.id as number
export async function order(store: Store, items: { v: number; q: number }[], over: Partial<PlaceInput> = {}): Promise<PlaceInput> {
  const cartToken = token(18)
  await db`insert into carts (store_id, token, lines) values (${store.id}, ${cartToken}, ${db.json(items)})`
  return { cartToken, items, name: 'Asha Roy', phone: '98300 11223', address: { line1: '12 Station Road', city: 'Panskura', pincode: '721139' }, payment: 'cod', ...over }
}
export const stockOf = async (store: Store, variant: number) => (await db`select sum(qty)::int as n from inventory where store_id = ${store.id} and variant_id = ${variant}`)[0]!.n as number
