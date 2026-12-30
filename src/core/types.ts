export type Img = { src: string; w: number; h: number; alt?: string; tone?: string }
export type Address = { line1?: string; line2?: string; landmark?: string; city?: string; state?: string; pincode?: string }
export type Hours = Record<string, [number, number]>
export type Option = { name: string; values: string[] }

export type StoreSettings = {
  taxBps: number            // default GST rate, 1800 = 18%, -1 = clothing and footwear, by price
  taxIncluded: boolean      // Indian MRP is always tax-inclusive
  lowStock: number
  returnDays: number
  orderNote: boolean
  whatsappButton: boolean
  invoicePrefix: string
  invoiceNote: string
  officer: string           // who answers complaints; Indian rules ask every online shop to name someone
  /** Store credit as a thank-you: a share of each order back, one for a review, one for each side when a friend orders. Paise and basis points. */
  rewards: { on: boolean; back: number; review: number; give: number; get: number }
  reviews: { on: boolean; check: boolean; ask: number }   // check: a person reads each review before it shows. ask: days after delivery, 0 = never
  gifts: { on: boolean; amounts: number[] }
  exchange: boolean                                 // customers may ask for another size or colour instead of money
  cod: { strikes: number }                          // no pay on delivery for people who sent back this many parcels unpaid; 0 = always allow
  agents: boolean                                   // AI apps such as Claude and ChatGPT may search the shop and fill a bag for someone
  digest: boolean                                   // a short summary of yesterday, every morning by email
}
export type StoreSeo = {
  title?: string; description?: string; image?: string
  google?: string; bing?: string; ga4?: string; metaPixel?: string
  indexNowKey?: string; hidden?: boolean
  homeAt?: string           // when the home page was last redesigned, for the sitemap
}
export type Store = {
  id: number; slug: string; name: string; status: 'active' | 'paused' | 'suspended' | 'closed'
  plan_id: string; trial_ends_at: Date | null; renews_at: Date | null
  currency: string; timezone: string; email: string | null; phone: string | null; legal_name: string | null; gstin: string | null
  address: Address; logo: string | null; theme: Theme; theme_draft: Theme | null; seo: StoreSeo; settings: StoreSettings; extras: Extras; partner_id: number | null; created_at: Date
}
/** What the platform team gave one store on top of its plan. A limit that is not there stays as the plan has it; null means no limit. */
export type Extras = { allows?: Feature[]; product_limit?: number | null; staff_limit?: number | null; outlet_limit?: number | null; ai_limit?: number | null; why?: string }
export type Plan = {
  id: string; name: string; blurb: string; price: number; yearly: number
  product_limit: number | null; staff_limit: number | null; outlet_limit: number | null; ai_limit: number | null; features: string[]; allows: Feature[]; position: number; active: boolean
}
/** Things a plan can switch on. */
export const FEATURES = { domain: 'Your own domain', riders: 'Same-day delivery with your own riders', reminders: 'Reminders for left-behind bags', partners: 'Partner shops with commission' } as const
export type Feature = keyof typeof FEATURES
export type Section = { id: string; type: string; hidden?: boolean; [k: string]: unknown }
export type Theme = {
  preset: string
  colors: { bg: string; ink: string; accent: string; onAccent: string; soft: string }
  font: string; radius: number; header: 'left' | 'center'; ratio: '1/1' | '4/5' | '3/4'
  announcement?: { text: string; link?: string }
  menu: { label: string; href: string }[]
  footer: { about?: string; links: { label: string; href: string }[]; instagram?: string; facebook?: string; youtube?: string }
  sections: Section[]
}
export type Outlet = {
  id: number; store_id: number; handle: string; name: string; kind: 'own' | 'partner'; about: string; logo: string | null
  phone: string | null; address: Address; pincode: string | null; lat: number | null; lng: number | null; hours: Hours
  is_open: boolean; prep_min: number; commission_bps: number; position: number; active: boolean; rights: Right[]; upi: string | null
}
/** What the people behind a counter may do in the shop app. */
export const RIGHTS = { bill: 'Make bills at the counter', stock: 'Change stock', returns: 'Take returns', money: 'Give money back, and lower a price by hand', add: 'Add products', live: 'New products go live at once' } as const
export type Right = keyof typeof RIGHTS
export type Product = {
  id: number; store_id: number; handle: string; title: string; description: string; brand: string | null; type: string | null
  status: 'active' | 'draft' | 'archived'; options: Option[]; tags: string[]; images: Img[]; attrs: [string, string][]
  hsn: string | null; tax_bps: number | null; seo_title: string | null; seo_description: string | null; outlet_id: number | null
  price: number; price_max: number; mrp: number | null; off_pct: number; stock: number; in_stock: boolean; facets: string[]; sold: number
  rating_n: number; rating_sum: number
  published_at: Date | null; created_at: Date; updated_at: Date
}
export type Variant = {
  id: number; product_id: number; title: string; o1: string | null; o2: string | null; o3: string | null; sku: string | null; barcode: string | null
  price: number; mrp: number | null; cost: number | null; weight_g: number; track: boolean; backorder: boolean; image: number | null; position: number
  qty: number
}
/** What a product tile needs, and nothing else. */
export type Card = Pick<Product, 'id' | 'handle' | 'title' | 'brand' | 'price' | 'price_max' | 'mrp' | 'off_pct' | 'in_stock' | 'rating_n' | 'rating_sum'> & { image: Img | null; image2: Img | null }
export type Collection = {
  id: number; handle: string; title: string; description: string; image: string | null; kind: 'manual' | 'smart'; rules: Rules
  sort: string; seo_title: string | null; seo_description: string | null; position: number; active: boolean; updated_at: Date
}
export type Rule = { field: 'tag' | 'brand' | 'type' | 'title' | 'price' | 'off'; op: 'is' | 'not' | 'has' | 'gt' | 'lt'; value: string }
export type Rules = { match: 'all' | 'any'; rules: Rule[] }
export type Zone = {
  id: number; name: string; kind: 'radius' | 'pincodes' | 'india'; mode: 'local' | 'courier' | 'pickup'; outlet_id: number | null; radius_km: number | null
  pincodes: string[]; fee: number; free_above: number | null; min_order: number; eta: string; eta_min: number | null; cod: boolean; try_at_door: boolean; position: number; active: boolean
}
export type Discount = {
  id: number; code: string; title: string; kind: 'percent' | 'fixed' | 'free_shipping' | 'bxgy' | 'tiers'; value: number; min_subtotal: number; max_off: number | null
  usage_limit: number | null; used: number; per_customer: number | null; first_order: boolean; automatic: boolean; starts_at: Date | null; ends_at: Date | null; active: boolean
  rule: { buy?: number; get?: number; off?: number; steps?: [pieces: number, off: number][] }
  collections: number[]; products: number[]         // both empty: the whole shop
  listed?: boolean                                  // shown on product pages
}
export type Order = {
  id: number; store_id: number; number: number; token: string; customer_id: number | null; name: string; phone: string; email: string | null
  address: Address; pincode: string | null; lat: number | null; lng: number | null; status: OrderStatus; payment_method: string
  payment_status: 'unpaid' | 'paid' | 'part_refunded' | 'refunded'; mode: OrderMode; zone_name: string | null; eta: string | null; promise_at: Date | null
  try_at_door: boolean; subtotal: number; discount: number; shipping: number; cod_fee: number; tax: number; fee_bps: number; total: number; refunded: number; coupon: string | null
  credit: number            // the part of the total paid with store credit
  referrer_id: number | null; staff: string | null; campaign_id: number | null; risk: number; flags: string[]
  note: string; staff_note: string; tags: string[]; source: string | null; whatsapp_ok: boolean; expires_at: Date | null
  created_at: Date; updated_at: Date; paid_at: Date | null; delivered_at: Date | null; cancelled_at: Date | null
}
/** counter: sold over the counter. digital: a gift card, nothing to deliver. */
export type OrderMode = 'local' | 'courier' | 'pickup' | 'counter' | 'digital'
/** What still has to be paid in money, after store credit. */
export const dueOf = (o: Pick<Order, 'total' | 'credit'>) => Math.max(0, o.total - o.credit)
export type OrderStatus = 'pending' | 'new' | 'confirmed' | 'packed' | 'shipped' | 'delivered' | 'cancelled' | 'returned'
export type OrderItem = {
  id: number; order_id: number; fulfilment_id: number | null; outlet_id: number | null; product_id: number | null; variant_id: number | null
  title: string; variant: string; sku: string | null; image: string | null; hsn: string | null; price: number; mrp: number | null; qty: number
  discount: number; tax_bps: number; tax: number; total: number; returned: number
}
export type FulfilmentStatus = 'waiting' | 'new' | 'accepted' | 'packed' | 'picked' | 'delivered' | 'failed' | 'returned' | 'cancelled'
export type Fulfilment = {
  id: number; order_id: number; outlet_id: number; status: FulfilmentStatus; rider_id: number | null; rider_fee: number; otp: string | null; cash: number | null
  provider: string | null; courier: string | null; awb: string | null; tracking_url: string | null; label_url: string | null; provider_ref: string | null
  accepted_at: Date | null; packed_at: Date | null; picked_at: Date | null; delivered_at: Date | null; proof: Img | null
}

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: 'info' | 'warn' | 'good' | 'bad' | 'mute' }> = {
  pending: { label: 'Awaiting payment', tone: 'mute' }, new: { label: 'New', tone: 'warn' }, confirmed: { label: 'Confirmed', tone: 'info' },
  packed: { label: 'Packed', tone: 'info' }, shipped: { label: 'On the way', tone: 'info' }, delivered: { label: 'Delivered', tone: 'good' },
  cancelled: { label: 'Cancelled', tone: 'bad' }, returned: { label: 'Returned', tone: 'bad' },
}
export const PAY_STATUS = { unpaid: { label: 'Unpaid', tone: 'warn' }, paid: { label: 'Paid', tone: 'good' }, part_refunded: { label: 'Part refunded', tone: 'mute' }, refunded: { label: 'Refunded', tone: 'mute' } } as const

export const DEFAULT_SETTINGS: StoreSettings = {
  taxBps: 0, taxIncluded: true, lowStock: 3, returnDays: 7, orderNote: true, whatsappButton: true, invoicePrefix: 'INV-', invoiceNote: '', officer: '',
  rewards: { on: false, back: 200, review: 0, give: 10000, get: 10000 }, reviews: { on: true, check: false, ask: 4 }, gifts: { on: false, amounts: [50000, 100000, 200000, 500000] }, exchange: true, cod: { strikes: 3 }, agents: true, digest: true,
}
