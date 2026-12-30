import { limit } from '#core/auth.ts'
import { read, UserError } from '#core/db.ts'
import { saveImage } from '#core/media.ts'
import { getStore } from '#web/data.ts'
import { ip } from '#web/session.ts'
/** A shopper's photo for a review or a return. Only someone who holds an order link can add one. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const store = await getStore((await params).slug), from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
    if (!store) return Response.json({ error: 'Not found' }, { status: 404 })
    if (from && (!URL.canParse(from) || new URL(from).host !== host)) return Response.json({ error: 'Not allowed' }, { status: 403 })
    await limit(`photo:${store.id}:${await ip()}`, 25, 3600)
    const fd = await req.formData(), f = fd.get('file'), token = String(fd.get('token') ?? '')
    const [[o]] = await read(store.id, (q) => [q`select 1 from orders where store_id = ${store.id} and token = ${token} and status = 'delivered'`])
    if (!o) throw new UserError('Photos can be added once the order has been delivered.')
    if (!(f instanceof File) || !f.size) throw new UserError('Pick a photo first.')
    if (f.size > 12e6) throw new UserError('That photo is larger than 12 MB.')
    return Response.json(await saveImage(store.id, Buffer.from(await f.arrayBuffer())))
  } catch (e) { if (e instanceof UserError) return Response.json({ error: e.message }, { status: 422 }); console.error('[photo]', e); return Response.json({ error: 'That file could not be read as a photo.' }, { status: 422 }) }
}
