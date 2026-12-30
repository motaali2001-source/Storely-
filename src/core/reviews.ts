// Reviews from people who really received the product. Nobody else can write one.
import { json, tenant, UserError, type Q } from './db.ts'
import { first } from './format.ts'
import { notice } from './notices.ts'
import { audit } from './stores.ts'
import type { Img, Order, Store } from './types.ts'
import { giveCredit } from './wallet.ts'

export type Review = { id: number; product_id: number; order_id: number | null; customer_id: number | null; name: string; stars: number; body: string; images: Img[]; status: 'waiting' | 'shown' | 'hidden'; why: string | null; reply: string | null; replied_at: Date | null; created_at: Date }
export type Rating = { n: number; avg: number; stars: [number, number, number, number, number] }

/** Links, phone numbers and email addresses are held back for a person to read: that is how spam and private details get in. */
export const needsLook = (s: string) => /https?:|www\.|\b[\w.+-]+@[\w-]+\.\w{2,}|(?:\+?\d[\s-]?){9,}|\b(?:telegram|t\.me|wa\.me)\b/i.test(s)

/** What this order can still be reviewed for: delivered, kept, and not reviewed yet. */
export const reviewable = (q: Q, storeId: number, orderId: number) => q<{ product_id: number; title: string; variant: string; image: string | null; handle: string; stars: number | null; body: string | null }[]>`
  select i.product_id, max(i.title) as title, max(i.variant) as variant, max(i.image) as image, max(p.handle) as handle, max(r.stars)::int as stars, max(r.body) as body
  from order_items i join products p on p.store_id = i.store_id and p.id = i.product_id left join reviews r on r.store_id = i.store_id and r.order_id = i.order_id and r.product_id = i.product_id
  where i.store_id = ${storeId} and i.order_id = ${orderId} and i.returned < i.qty group by i.product_id order by min(i.id)`

export async function writeReview(store: Pick<Store, 'id' | 'settings'>, i: { token: string; productId: number; stars: number; body: string; images?: Img[]; name?: string }) {
  const body = i.body.trim().slice(0, 2000), stars = Math.round(i.stars)
  if (!store.settings.reviews.on) throw new UserError('This shop does not take reviews.')
  if (!(stars >= 1 && stars <= 5)) throw new UserError('Choose 1 to 5 stars.', 'stars')
  return tenant(store.id, async (q) => {
    const [o] = await q<Order[]>`select * from orders where store_id = ${store.id} and token = ${i.token}`
    if (!o || o.status !== 'delivered') throw new UserError('You can review this once it has been delivered.')
    const [item] = await q`select 1 from order_items where store_id = ${store.id} and order_id = ${o.id} and product_id = ${i.productId} and returned < qty limit 1`
    if (!item) throw new UserError('This product is not in your order.')
    const status = store.settings.reviews.check || needsLook(body) || needsLook(i.name ?? '') ? 'waiting' : 'shown', images = (i.images ?? []).slice(0, 5)
    // Writing again replaces the first version. A review the shop hid stays hidden.
    const [r] = await q<Review[]>`insert into reviews (store_id, product_id, order_id, customer_id, name, stars, body, images, status) values (${store.id}, ${i.productId}, ${o.id}, ${o.customer_id}, ${(i.name?.trim() || first(o.name)).slice(0, 40)}, ${stars}, ${body}, ${json(images)}, ${status})
      on conflict (store_id, order_id, product_id) where order_id is not null do update set name = excluded.name, stars = excluded.stars, body = excluded.body, images = case when jsonb_array_length(excluded.images) > 0 then excluded.images else reviews.images end,
        status = case when reviews.status = 'hidden' then 'hidden' else excluded.status end returning *`
    // The thank-you is the same for one star and for five, and one order earns it once.
    const { on, review } = store.settings.rewards
    let earned = 0
    if (on && review > 0 && body.length >= 20 && o.customer_id && !(await q`select 1 from credit_moves where store_id = ${store.id} and order_id = ${o.id} and kind = 'review'`).length) { await giveCredit(q, store.id, { customerId: o.customer_id, amount: review, kind: 'review', orderId: o.id, note: `Order #${o.number}` }); earned = review }
    // The shop hears about every review that waits for a decision, and about the ones that need an answer.
    if (r!.status === 'waiting' || (r!.status === 'shown' && stars <= 3)) await notice(q, store.id, { kind: 'review', title: r!.status === 'waiting' ? 'A review waits for you' : `${stars} ${stars === 1 ? 'star' : 'stars'} from ${r!.name}`, body: body || 'They wrote no words.', href: `/reviews${r!.status === 'waiting' ? '?tab=waiting' : ''}`, perm: 'products' })
    return { review: r!, earned }
  })
}
export const reviewsOf = (q: Q, storeId: number, productId: number, o: { limit?: number; before?: number; stars?: number; photos?: boolean } = {}) => q<Review[]>`select id, product_id, name, stars, body, images, reply, replied_at, created_at, order_id from reviews where store_id = ${storeId} and product_id = ${productId} and status = 'shown'
  ${o.before ? q`and id < ${o.before}` : q``} ${o.stars ? q`and stars = ${o.stars}` : q``} ${o.photos ? q`and jsonb_array_length(images) > 0` : q``} order by id desc limit ${o.limit ?? 6}`
export async function ratingOf(q: Q, storeId: number, productId: number): Promise<Rating> {
  const rows = await q`select stars, count(*)::int as n from reviews where store_id = ${storeId} and product_id = ${productId} and status = 'shown' group by stars`, stars: Rating['stars'] = [0, 0, 0, 0, 0]
  for (const r of rows) stars[r.stars - 1] = r.n
  const n = stars.reduce((a, b) => a + b, 0)
  return { n, avg: n ? Math.round((stars.reduce((a, c, i) => a + c * (i + 1), 0) / n) * 10) / 10 : 0, stars }
}
/** Good recent words about the whole shop, for the home page: one per product, so one bestseller does not fill it. */
export const praise = (q: Q, storeId: number, limit = 6) => q<(Pick<Review, 'id' | 'name' | 'stars' | 'body' | 'images' | 'created_at'> & { title: string; handle: string })[]>`select r.id, r.name, r.stars, r.body, r.images, r.created_at, p.title, p.handle
  from (select distinct on (product_id) * from (select distinct on (body) * from (select * from reviews where store_id = ${storeId} and status = 'shown' order by id desc limit 300) a where stars >= 4 and length(body) between 30 and 400 order by body, id desc) b order by product_id, stars desc, id desc) r
  join products p on p.store_id = r.store_id and p.id = r.product_id and p.status = 'active' order by r.id desc limit ${limit}`

export type ReviewRow = Review & { title: string; handle: string; image: string | null; number: number | null }
export const reviewList = (q: Q, storeId: number, o: { status?: string; stars?: number; productId?: number; before?: number; limit?: number }) => q<ReviewRow[]>`select r.*, p.title, p.handle, p.images -> 0 ->> 'src' as image, o.number from reviews r join products p on p.store_id = r.store_id and p.id = r.product_id left join orders o on o.store_id = r.store_id and o.id = r.order_id
  where r.store_id = ${storeId} ${o.status ? q`and r.status = ${o.status}` : q``} ${o.stars ? q`and r.stars = ${o.stars}` : q``} ${o.productId ? q`and r.product_id = ${o.productId}` : q``} ${o.before ? q`and r.id < ${o.before}` : q``} order by r.id desc limit ${o.limit ?? 30}`
export async function setReview(q: Q, storeId: number, id: number, status: Review['status'], why: string, actor: string) {
  if (status === 'hidden' && why.trim().length < 3) throw new UserError('Choose why you are hiding it.', 'why')
  const [r] = await q`update reviews set status = ${status}, why = ${status === 'hidden' ? why.trim().slice(0, 200) : null} where store_id = ${storeId} and id = ${id} returning product_id, stars`
  if (!r) throw new UserError('Review not found.')
  await audit(q, storeId, actor, status === 'hidden' ? 'hid' : 'showed', 'review', id, { stars: r.stars, why })
  return r.product_id as number
}
export async function replyReview(q: Q, storeId: number, id: number, text: string) {
  const t = text.trim().slice(0, 1000), [r] = await q`update reviews set reply = ${t || null}, replied_at = ${t ? new Date() : null} where store_id = ${storeId} and id = ${id} returning product_id`
  if (!r) throw new UserError('Review not found.')
  return r.product_id as number
}
