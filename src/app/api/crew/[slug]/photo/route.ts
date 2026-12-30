import { limit } from '#core/auth.ts'
import { UserError } from '#core/db.ts'
import { saveImage } from '#core/media.ts'
import { rider, seller } from '#crew/session.ts'
/** A photo from the shop's shelf, or from the door. Only people who are signed in to one of the two apps may send one. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const slug = (await params).slug, from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host'), door = new URL(req.url).searchParams.get('for') === 'door', s = door ? await rider(slug) : await seller(slug)
    if (!s || (from && (!URL.canParse(from) || new URL(from).host !== host))) return Response.json({ error: 'Sign in again.' }, { status: 401 })
    if (!door && !(s.me as { rights?: string[] }).rights?.includes('add')) return Response.json({ error: 'The store has not switched this on for your shop.' }, { status: 403 })
    await limit(`crew-photo:${s.store.id}:${door ? 'r' : 's'}${s.me.id}`, 200, 3600)
    const f = (await req.formData()).get('file')
    if (!(f instanceof File) || !f.size) throw new UserError('Take a photo first.'); if (f.size > 15e6) throw new UserError('That photo is larger than 15 MB.')
    return Response.json(await saveImage(s.store.id, Buffer.from(await f.arrayBuffer())))
  } catch (e) { if (e instanceof UserError) return Response.json({ error: e.message }, { status: 422 }); console.error('[crew photo]', e); return Response.json({ error: 'That file could not be read as a photo.' }, { status: 422 }) }
}
