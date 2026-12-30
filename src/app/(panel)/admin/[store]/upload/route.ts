import { limit } from '#core/auth.ts'
import { UserError } from '#core/db.ts'
import { saveImage } from '#core/media.ts'
import { edit, staff } from '#web/session.ts'
/** One photo in, every size out. */
export async function POST(req: Request, { params }: { params: Promise<{ store: string }> }) {
  try {
    // Anyone in the team may add a photo to a question for our support, also when the plan has ended.
    const slug = (await params).store, help = new URL(req.url).searchParams.get('for') === 'help', s = help ? await staff(slug) : await edit(slug, 'products').catch((e) => (e instanceof UserError ? edit(slug, 'storefront') : Promise.reject(e))), from = req.headers.get('origin')
    if (from && new URL(from).host !== (req.headers.get('x-forwarded-host') ?? req.headers.get('host'))) return Response.json({ error: 'Not allowed' }, { status: 403 })
    if (help) await limit(`help-photo:${s.user.id}`, 40, 3600)
    const f = (await req.formData()).get('file')
    if (!(f instanceof File)) throw new UserError('Pick a photo first.')
    if (f.size > 15e6) throw new UserError('That photo is larger than 15 MB.')
    return Response.json(await saveImage(s.store.id, Buffer.from(await f.arrayBuffer())))
  } catch (e) { if (e instanceof UserError) return Response.json({ error: e.message }, { status: 422 }); console.error('[upload]', e); return Response.json({ error: 'That file could not be read as a photo.' }, { status: 422 }) }
}
