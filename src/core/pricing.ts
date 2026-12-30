// The one place that decides what an order costs. Pure functions: same input, same answer, easy to test.
import { money, plural } from './format.ts'
import type { Discount } from './types.ts'

export type Line = {
  variantId: number; productId: number; outletId: number | null; handle: string; title: string; variant: string; sku: string | null; hsn: string | null
  image: string | null; price: number; mrp: number | null; cost?: number | null; qty: number; weight: number; taxBps: number; max: number; ok: boolean
  collections?: number[]      // only filled when an offer needs it
}
/** Clothing and footwear in India: 5% while one piece sells for up to ₹2,500 before tax, 18% above (since 22 September 2025). */
export const BY_PRICE = -1
export const GST_RATES: [number, string][] = [[0, 'No GST'], [500, '5%'], [1800, '18%'], [4000, '40%'], [300, '3%, gold and jewellery'], [BY_PRICE, 'Clothing and footwear: 5% up to ₹2,500 a piece, 18% above']]
export const rateOf = (bps: number, each: number, included: boolean) => (bps !== BY_PRICE ? bps : (included ? each / 1.05 : each) <= 250000 ? 500 : 1800)
/** The tax sitting inside an amount that already includes it. */
export const taxInside = (amount: number, bps: number) => amount - Math.round((amount * 10000) / (10000 + bps))
export type PricedLine = Line & { gross: number; discount: number; tax: number; total: number }
export type Priced = {
  lines: PricedLine[]; items: number; subtotal: number; savings: number; discount: number; coupon: string | null; couponTitle: string | null; couponError: string | null
  freeShipping: boolean; nudge: string | null; shipping: number; codFee: number; tax: number; total: number
  /** GST rate inside the delivery and pay-on-delivery charges: they follow the goods, at the highest rate in the bag. */
  feeBps: number
}
export type Buyer = { ordersBefore: number; usesOfCode: number }

/** The offer in one line, the same words for shoppers and for the shop. */
export function offerText(d: Pick<Discount, 'kind' | 'value' | 'max_off' | 'rule' | 'min_subtotal' | 'first_order'>) {
  const steps = [...(d.rule.steps ?? [])].sort((a, b) => a[0] - b[0]), what = d.kind === 'percent' ? `${d.value / 100}% off${d.max_off ? `, up to ${money(d.max_off)}` : ''}` : d.kind === 'fixed' ? `${money(d.value)} off` : d.kind === 'free_shipping' ? 'Free delivery'
    : d.kind === 'bxgy' ? `Buy ${d.rule.buy ?? 1}, get ${d.rule.get ?? 1} ${off(d.rule.off ?? 10000)}` : steps.length ? `Buy ${steps.map(([n, x]) => `${n} for ${x / 100}% off`).join(', ')}` : 'More for less'
  return `${what}${d.min_subtotal ? ` on orders of ${money(d.min_subtotal)} or more` : ''}${d.first_order ? ', first order only' : ''}`
}
/** An offer can be for the whole shop, for some collections, or for single products. */
export const inScope = (d: Pick<Discount, 'collections' | 'products'>, l: Pick<Line, 'productId' | 'collections'>) => (!d.collections.length && !d.products.length) || d.products.includes(l.productId) || !!l.collections?.some((c) => d.collections.includes(c))
const off = (bps: number) => (bps >= 10000 ? 'free' : `at ${bps / 100}% off`)
/** What is still missing before an offer applies, or null when it does. */
function missing(d: Discount, lines: Line[]): string | null {
  const hit = lines.filter((l) => inScope(d, l)), sum = hit.reduce((a, l) => a + l.price * l.qty, 0), n = hit.reduce((a, l) => a + l.qty, 0)
  if (!sum) return 'This code is for other products.'
  if (sum < d.min_subtotal) return `Add ${money(d.min_subtotal - sum)} more to use this code.`
  if (d.kind === 'bxgy') { const { buy = 1, get = 1 } = d.rule; if (n < buy + get) return `Add ${buy + get - n} more to get ${get} ${off(d.rule.off ?? 10000)}.` }
  if (d.kind === 'tiers') { const s = [...(d.rule.steps ?? [])].sort((a, b) => a[0] - b[0])[0]; if (s && n < s[0]) return `Add ${s[0] - n} more for ${s[1] / 100}% off.` }
  return null
}
export function discountError(d: Discount, lines: Line[], buyer: Buyer | null, now = new Date()): string | null {
  if (!d.active) return 'This code is not active.'
  if (d.starts_at && d.starts_at > now) return 'This code has not started yet.'
  if (d.ends_at && d.ends_at < now) return 'This code has expired.'
  if (d.usage_limit != null && d.used >= d.usage_limit) return 'This code has been fully used.'
  if (buyer && d.first_order && buyer.ordersBefore > 0) return 'This code is for first orders only.'
  if (buyer && d.per_customer != null && buyer.usesOfCode >= d.per_customer) return 'You have already used this code.'
  return missing(d, lines)
}

/** "Add 1 more to get 1 free": shown for automatic offers that are close, and for the next quantity price. */
export function nudge(d: Discount, lines: Line[]): string | null {
  const hit = lines.filter((l) => inScope(d, l)), sum = hit.reduce((a, l) => a + l.price * l.qty, 0), n = hit.reduce((a, l) => a + l.qty, 0), name = d.title ? `${d.title}: ` : ''
  if (!sum) return null
  if (sum < d.min_subtotal) return d.min_subtotal - sum <= d.min_subtotal * 0.5 ? `${name}add ${money(d.min_subtotal - sum)} more` : null
  if (d.kind === 'bxgy') { const { buy = 1, get = 1 } = d.rule, left = buy + get - (n % (buy + get)); return n % (buy + get) >= buy || (n < buy + get && left <= get) ? `${name}add ${left} more to get ${get} ${off(d.rule.off ?? 10000)}` : null }
  if (d.kind === 'tiers') { const s = [...(d.rule.steps ?? [])].sort((a, b) => a[0] - b[0]).find(([q]) => q > n); return s && s[0] - n <= 2 ? `${name}add ${plural(s[0] - n, 'more piece')} for ${s[1] / 100}% off` : null }
  return null
}

/** What an offer takes off each line, in paise. */
export function discountSplit(d: Discount, lines: Line[]): number[] {
  const hit = lines.map((l) => inScope(d, l)), gross = lines.map((l, i) => (hit[i] ? l.price * l.qty : 0)), sum = gross.reduce((a, b) => a + b, 0), cap = Math.min(d.max_off ?? Infinity, sum)
  const share = (amount: number) => allocate(Math.max(0, Math.min(Math.floor(amount), cap)), gross)
  if (d.kind === 'percent') return share((sum * d.value) / 10000)
  if (d.kind === 'fixed') return share(d.value)
  const n = lines.reduce((a, l, i) => a + (hit[i] ? l.qty : 0), 0)
  if (d.kind === 'tiers') { const s = [...(d.rule.steps ?? [])].sort((a, b) => b[0] - a[0]).find(([q]) => n >= q); return share(s ? (sum * s[1]) / 10000 : 0) }
  if (d.kind === 'bxgy') {
    // The cheapest pieces are the free ones, which is what "buy 2, get 1" means to a shopper.
    const { buy = 1, get = 1 } = d.rule, out = lines.map(() => 0)
    let left = Math.floor(n / (buy + get)) * get
    for (const i of lines.map((_, i) => i).filter((i) => hit[i]).sort((a, b) => lines[a]!.price - lines[b]!.price)) { const k = Math.min(left, lines[i]!.qty); out[i] = Math.floor((lines[i]!.price * k * Math.min(10000, d.rule.off ?? 10000)) / 10000); left -= k }
    const all = out.reduce((a, b) => a + b, 0)
    return all > cap ? allocate(cap, out) : out
  }
  return lines.map(() => 0)
}

/** Splits an amount across lines by value, to the paisa, so GST per line adds up to the bill. */
export function allocate(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!amount || !sum) return weights.map(() => 0)
  let left = amount, w = sum
  return weights.map((x) => { const part = w ? Math.round((left * x) / w) : 0; left -= part; w -= x; return part })
}

export function price(lines: Line[], o: {
  discount?: Discount | null; couponError?: string | null; shipping?: number; freeAbove?: number | null; codFee?: number; taxIncluded: boolean; buyer?: Buyer | null; nudge?: string | null
  extraOff?: number            // taken off by staff at the counter or on the phone
}): Priced {
  const gross = lines.map((l) => l.price * l.qty)
  const subtotal = gross.reduce((a, b) => a + b, 0)
  const err = o.couponError ?? (o.discount ? discountError(o.discount, lines, o.buyer ?? null) : null)
  const d = !err && o.discount ? o.discount : null
  const offer = d ? discountSplit(d, lines) : lines.map(() => 0), rest = gross.map((g, i) => g - offer[i]!)
  const extra = allocate(Math.max(0, Math.min(o.extraOff ?? 0, rest.reduce((a, b) => a + b, 0))), rest), share = offer.map((x, i) => x + extra[i]!)
  const discount = share.reduce((a, b) => a + b, 0)
  const priced = lines.map((l, i): PricedLine => {
    const net = gross[i]! - share[i]!, taxBps = rateOf(l.taxBps, net / l.qty, o.taxIncluded)
    const tax = o.taxIncluded ? taxInside(net, taxBps) : Math.round((net * taxBps) / 10000)
    return { ...l, taxBps, gross: gross[i]!, discount: share[i]!, tax, total: net + (o.taxIncluded ? 0 : tax) }
  })
  const net = subtotal - discount
  const freeShipping = d?.kind === 'free_shipping' || (o.freeAbove != null && net >= o.freeAbove)
  const shipping = freeShipping ? 0 : (o.shipping ?? 0)
  const tax = priced.reduce((a, l) => a + l.tax, 0)
  const codFee = o.codFee ?? 0
  return {
    lines: priced, items: lines.reduce((a, l) => a + l.qty, 0), subtotal, discount, coupon: d?.code ?? null, couponTitle: d?.title || null, couponError: err ?? null,
    savings: lines.reduce((a, l) => a + Math.max(0, (l.mrp ?? l.price) - l.price) * l.qty, 0) + discount,
    freeShipping, nudge: o.nudge ?? null, shipping, codFee, tax, feeBps: priced.reduce((a, l) => Math.max(a, l.taxBps), 0), total: net + shipping + codFee + (o.taxIncluded ? 0 : tax),
  }
}
