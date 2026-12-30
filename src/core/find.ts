// Finding things by a few typed letters. Reads from the my_… views, where Postgres may use the letter (trigram) indexes.
import type { Q } from './db.ts'

/** "Sen  Riya" → ["sen", "riya"]; a phone number typed any way becomes its last ten digits. */
export function terms(text: string) {
  const digits = text.replace(/[\s+()-]/g, '')
  if (/^\d{10,14}$/.test(digits)) return [digits.slice(-10)]
  return text.trim().toLowerCase().replace(/^#/, '').split(/\s+/).filter(Boolean).slice(0, 6)
}
/** Rows whose column has every word, in any order. */
export const hasWords = (q: Q, column: 'title' | 'find', text: string) => terms(text).map((w) => q`and ${q(column)} ilike ${`%${w.replace(/[%_\\]/g, '\\$&')}%`}`).reduce((a, b) => q`${a} ${b}`, q``)
/** Products with these words in the name, or with exactly this SKU or barcode. */
export const productIds = (q: Q, storeId: number, text: string) => q`(select id from my_products where store_id = ${storeId} ${hasWords(q, 'title', text)}
  union select product_id from variants where store_id = ${storeId} and sku = ${text.trim()} union select product_id from variants where store_id = ${storeId} and barcode = ${text.trim()})`
