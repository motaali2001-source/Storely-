import { limit } from '#core/auth.ts'
import { talk, type Said } from '#core/assistant.ts'
import { UserError } from '#core/db.ts'
import { usage } from '#core/stores.ts'
import { kick } from '#web/action.ts'
import { drop, purgeProducts, tag } from '#web/cache.ts'
import { staff } from '#web/session.ts'

export const maxDuration = 300
/** One question, or one yes or no. The answer comes back piece by piece. */
export async function POST(req: Request, { params }: { params: Promise<{ store: string }> }) {
  const s = await staff((await params).store), from = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  if (from && (!URL.canParse(from) || new URL(from).host !== host)) return Response.json({ error: 'Not allowed' }, { status: 403 })
  const b = await req.json().catch(() => ({})), id = s.store.id, text = new TextEncoder(), actor = s.support ? `${s.user.name} (support)` : s.user.name
  const stream = new ReadableStream({
    async start(c) {
      let open = true; const send = (e: Said | { t: 'error'; message: string }) => { if (open) try { c.enqueue(text.encode(`data: ${JSON.stringify(e)}\n\n`)) } catch { open = false } }
      try {
        await limit(`ai:${id}:${s.user.id}`, 30, 300)
        if (!s.support && (s.store.status === 'suspended' || (await usage(s.store)).locked)) throw new UserError('Your plan has ended. Choose a plan under Plan and billing to use the assistant.')
        await talk({ store: s.store, userId: s.user.id, name: s.user.name, role: s.role, actor, can: s.can, touch: (t) => { if (t.products?.length) { purgeProducts(id, t.products); drop(tag.catalog(id)) } if (t.store) drop(tag.store(id)) } },
          { chatId: Number(b.chat) || null, text: typeof b.text === 'string' ? b.text : '', page: typeof b.page === 'string' ? b.page : undefined, decide: Number(b.decide?.id) ? { id: Number(b.decide.id), ok: b.decide.ok === true } : undefined, signal: req.signal, emit: send })
      } catch (e) { if (!req.signal.aborted) { if (!(e instanceof UserError)) console.error('[assistant]', e); send({ t: 'error', message: e instanceof UserError ? e.message : 'Something went wrong on our side. Try again.' }) } }
      open = false; try { c.close() } catch { /* the reader has already left */ }
    },
  })
  kick()
  // "no-transform" keeps compression from holding the pieces back until the end.
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } })
}
