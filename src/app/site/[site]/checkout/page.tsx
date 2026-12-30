import type { Metadata } from 'next'
import { CheckoutForm } from '#store/checkout.tsx'
import { ctx } from '#store/server.tsx'
export const ensureStatic = 'navigation'
export const metadata: Metadata = { title: 'Checkout', robots: { index: false } }
export default async function Checkout() {
  const { store, base } = await ctx()
  if (store.status === 'paused') return <div className="empty"><h1>We are taking a short break</h1><p>New orders open again soon. Your bag stays on this phone until then.</p></div>
  return <div className="wrap"><h1 className="sr">Checkout</h1><CheckoutForm base={base} slug={store.slug} local={store.local} notes={store.settings.orderNote} whatsapp={store.whatsapp} /></div>
}
