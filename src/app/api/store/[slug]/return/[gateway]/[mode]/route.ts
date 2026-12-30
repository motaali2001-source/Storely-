// The browser comes back here from the payment page. Nothing is believed until the gateway's signature or API confirms it.
import { getConn } from '#core/connect.ts'
import { tenant } from '#core/db.ts'
import { provider } from '#core/payments/index.ts'
import { kick } from '#web/action.ts'
import { getStore } from '#web/data.ts'
import { origin, settle } from '#web/pay.ts'

type C = { params: Promise<{ slug: string; gateway: string; mode: string }> }
async function handle(req: Request, { params }: C) {
  const { slug, gateway, mode } = await params, store = await getStore(slug), p = provider(gateway)
  if (!store || !p) return new Response('Not found', { status: 404 })
  const base = `${await origin()}${mode === 'p' ? `/s/${slug}` : ''}`, conn = await tenant(store.id, (q) => getConn(q, store.id, 'payment', gateway))
  const data = Object.fromEntries(new URL(req.url).searchParams)
  if (req.method === 'POST') for (const [k, v] of new URLSearchParams(await req.text())) data[k] = v
  if (!conn) return Response.redirect(`${base}/account`, 303)
  try {
    const r = await p.confirm({ params: data, conn }), o = await settle(store.id, gateway, r)
    kick()
    return Response.redirect(o ? (r.paid ? `${base}/o/${o.token}?new=1` : `${base}/pay/${o.token}?failed=1`) : `${base}/account`, 303)
  } catch (e) { console.error('[payment return]', gateway, e); return Response.redirect(`${base}/account`, 303) }
}
export { handle as GET, handle as POST }
