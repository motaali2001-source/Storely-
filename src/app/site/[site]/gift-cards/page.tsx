import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { GiftForm } from '#store/gift.tsx'
import { ctx } from '#store/server.tsx'
import { getOnlineMethods } from '#web/data.ts'

export const ensureStatic = 'navigation'
export async function generateMetadata(): Promise<Metadata> { const { store } = await ctx(); return { title: 'Gift cards', description: `Send a gift card for ${store.name}. It arrives by email or WhatsApp within minutes.`, alternates: { canonical: `${store.url}/gift-cards` } } }
export default async function GiftCards() {
  const { store, base } = await ctx()
  if (!store.settings.gifts.on || !store.online) notFound()
  return <div className="wrap giftpage"><div className="stack"><h1>Give a gift card</h1><p className="mute" style={{ fontSize: '1.1rem', maxWidth: '46ch' }}>They choose what they like at {store.name}. It arrives {store.whatsapp ? 'by email or on WhatsApp' : 'by email'} as soon as you pay, and it adds up in their account if they get more than one.</p></div>
    <GiftForm base={base} name={store.name} amounts={store.settings.gifts.amounts} methods={await getOnlineMethods(store.id)} whatsapp={store.whatsapp} /></div>
}
