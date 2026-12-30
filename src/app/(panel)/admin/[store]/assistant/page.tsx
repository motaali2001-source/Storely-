import { notFound } from 'next/navigation'
import { aiReady } from '#core/claude.ts'
import { aiLeft, chatList, dropChat, readChat } from '#core/assistant.ts'
import { read } from '#core/db.ts'
import { first } from '#core/format.ts'
import { Assistant, type Idea } from '#admin/assistant.tsx'
import type { Perm } from '#core/auth.ts'
import { Head, None } from '#ui/kit.tsx'
import { staff } from '#web/session.ts'

export const metadata = { title: 'Assistant' }
const IDEAS: [Perm, ...Idea][] = [
  ['analytics', 'chart', 'How did last week go?', 'How did the last 7 days go compared with the week before? Show me the days in a chart.'], ['products', 'box', 'What should I reorder?', 'Which products will run out soon, and how many should I order?'], ['orders', 'bag', 'What needs me today?', 'What needs me today: new orders, returns to answer and anything that went wrong?'],
  ['analytics', 'cash', 'Where do I lose profit?', 'Where am I losing profit? Look at the last 30 days: discounts, returns and products that leave little over.'], ['discounts', 'chat', 'Write a festive campaign', 'Write a short WhatsApp campaign for the next festival, for customers who have not ordered for a while. Use a real offer if I have one.'], ['products', 'edit', 'Improve product texts', 'Find products with hardly any description and write a better one for the best seller among them.'], ['settings', 'gear', 'What should I set up next?', 'Look at how my shop is set up and tell me the one or two things worth doing next.'],
]
export default async function Page({ params, searchParams }: { params: Promise<{ store: string }>; searchParams: Promise<{ c?: string; q?: string }> }) {
  const s = await staff((await params).store), sp = await searchParams, id = s.store.id, base = `/admin/${s.store.slug}`
  if (!aiReady()) return s.user.is_ops ? <div className="main slim"><Head title="Assistant" /><section className="panel"><None icon="spark" title="Add a key to switch this on">Set ANTHROPIC_API_KEY and restart. Until then, stores do not see the assistant at all.</None></section></div> : notFound()
  const chat = Number(sp.c) ? await readChat(id, s.user.id, Number(sp.c)) : null, [[chats], left] = await Promise.all([read(id, (q) => [chatList(q, id, s.user.id)]), aiLeft(s.store)])
  async function remove(cid: number) { 'use server'; const w = await staff(s.store.slug); await dropChat(w.store.id, w.user.id, Number(cid)) }
  return <div className="main slim"><Assistant base={base} chat={chat?.id ?? null} items={chat?.items ?? []} chats={[...chats]} left={left.left} name={first(s.user.name)} ideas={IDEAS.filter(([p]) => s.can(p)).slice(0, 6).map(([, ...i]) => i)} ask={sp.q?.slice(0, 1000)} remove={remove} /></div>
}
