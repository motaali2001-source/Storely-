import { finishPlan, planHookOk } from '#core/billing.ts'
/** Razorpay tells us about a plan payment even when the browser closed too early. */
export async function POST(req: Request) {
  const raw = await req.text()
  if (raw.length > 200_000 || !planHookOk(raw, req.headers.get('x-razorpay-signature'))) return new Response('Refused', { status: 401 })
  const b = JSON.parse(raw), p = b.payload?.payment?.entity
  if ((b.event === 'payment.captured' || b.event === 'order.paid') && p?.order_id) await finishPlan(p.order_id, p.id, 'Razorpay')
  return new Response('ok')
}
