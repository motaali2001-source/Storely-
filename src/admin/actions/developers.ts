'use server'
import { refresh } from 'next/cache'
import { limit } from '#core/auth.ts'
import { tenant, UserError } from '#core/db.ts'
import { hookSecret, saveHook, tryHook } from '#core/hooks.ts'
import { enqueue } from '#core/jobs.ts'
import { dropKey, makeKey } from '#core/keys.ts'
import { audit, patchSettings } from '#core/stores.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { edit } from '#web/session.ts'

export async function putKey(slug: string, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'settings'), r = await tenant(s.store.id, async (q) => { const r = await makeKey(q, s.store.id, { name: str(f, 'name'), perms: f.getAll('perms').map(String), days: int(f, 'days') || null, actor: s.actor }); await audit(q, s.store.id, s.actor, 'made', 'key', str(f, 'name')); return r })
    refresh(); return { ok: 'Key made. Copy it now', data: { key: r.key } }
  })
}
export async function endKey(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'settings'); await tenant(s.store.id, async (q) => { const [k] = await dropKey(q, s.store.id, int(f, 'id')); if (k) await audit(q, s.store.id, s.actor, 'ended', 'key', k.name) }); refresh(); return 'The key no longer works' }) }
export async function putHook(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'settings'), r = await tenant(s.store.id, async (q) => { const r = await saveHook(q, s.store.id, { url: str(f, 'url'), topics: f.getAll('topics').map(String), note: str(f, 'note'), active: id ? flag(f, 'active') : true }, id); await audit(q, s.store.id, s.actor, id ? 'changed' : 'added', 'webhook', str(f, 'url').slice(0, 120)); return r })
    refresh(); return { ok: 'Webhook saved', data: { secret: r.secret } }
  })
}
export async function dropHook(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'settings'); await tenant(s.store.id, async (q) => { const [h] = await q`delete from webhooks where store_id = ${s.store.id} and id = ${int(f, 'id')} returning url`; if (h) await audit(q, s.store.id, s.actor, 'deleted', 'webhook', h.url.slice(0, 120)) }); refresh(); return 'Webhook deleted' }) }
export async function testHook(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'settings'); await limit(`hooktest:${s.store.id}`, 20, 600); await tryHook(s.store.id, int(f, 'id')); kick(); refresh(); return 'Test sent. The answer shows below in a moment' }) }
export async function resendHook(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'settings'); await tenant(s.store.id, async (q) => { const [x] = await q`update webhook_sends set status = 'waiting', error = null where store_id = ${s.store.id} and id = ${int(f, 'id')} and status <> 'waiting' returning id`; if (x) await enqueue(q, s.store.id, 'hook.send', { id: x.id }) }); kick(); refresh(); return 'Sending it again' }) }
export async function seeSecret(slug: string, id: number): Promise<State> { return attempt(async () => { const s = await edit(slug, 'settings'), secret = await tenant(s.store.id, (q) => hookSecret(q, s.store.id, id)); if (!secret) throw new UserError('This webhook is gone.'); return { data: { secret } } }) }
export async function putAgents(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'settings'), on = flag(f, 'agents'); await patchSettings(s.store.id, { agents: on }); await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, on ? 'opened' : 'closed', 'the shop for AI apps')); now(tag.store(s.store.id), tag.slug(slug)); refresh(); return on ? 'AI apps can search your shop' : 'AI apps can no longer search your shop' }) }
