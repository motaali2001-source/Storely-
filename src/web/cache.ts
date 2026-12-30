import { revalidateTag, updateTag } from 'next/cache'

export const tag = {
  slug: (slug: string) => `slug:${slug}`, store: (id: number) => `s${id}`, catalog: (id: number) => `s${id}:cat`, product: (id: number, pid: number) => `s${id}:p${pid}`,
}
/** After a merchant's edit, in a server action: the next visitor already sees the change. */
export const now = (...tags: string[]) => tags.forEach((t) => updateTag(t))
/** After orders and webhooks: visitors keep getting instant pages while fresh ones are built behind them. */
export const soon = (...tags: string[]) => tags.forEach((t) => revalidateTag(t, 'max'))
/** In route handlers, when the old page must not be shown again. */
export const drop = (...tags: string[]) => tags.forEach((t) => revalidateTag(t, { expire: 0 }))
export const purgeProducts = (storeId: number, ids: number[]) => { if (ids.length) soon(tag.catalog(storeId), ...ids.map((i) => tag.product(storeId, i))) }
