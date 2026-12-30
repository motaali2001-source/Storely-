'use server'
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { json, tenant, UserError } from '#core/db.ts'
import { AUTOS, cleanRules, rulesOf, saveAuto, saveCampaign, sizeOf, startCampaign, stopCampaign, type AutoKind } from '#core/marketing.ts'
import { audit } from '#core/stores.ts'
import { attempt, flag, int, kick, str, type State } from '#web/action.ts'
import { edit, staff } from '#web/session.ts'

const parse = (s: string) => { try { return JSON.parse(s) } catch { return [] } }
export async function putGroup(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'customers'), name = str(f, 'name').slice(0, 60), rules = cleanRules(parse(str(f, 'rules')))
    if (!name) throw new UserError('Give the group a name.', 'name'); if (!rules.length) throw new UserError('Add at least one rule.', 'rules')
    await tenant(s.store.id, async (q) => { if (id) await q`update customer_groups set name = ${name}, rules = ${json(rules)} where store_id = ${s.store.id} and id = ${id}`; else await q`insert into customer_groups (store_id, name, rules) values (${s.store.id}, ${name}, ${json(rules)})`; await audit(q, s.store.id, s.actor, id ? 'changed' : 'added', 'customer group', name) }); refresh(); return 'Group saved'
  })
}
export async function dropGroup(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'customers'); await tenant(s.store.id, (q) => q`delete from customer_groups where store_id = ${s.store.id} and id = ${int(f, 'id')}`); refresh(); return 'Group deleted' }) }
/** The live "142 people" while someone builds a group or picks an audience. */
export async function countGroup(slug: string, x: { rules?: unknown; audience?: string }): Promise<{ all: number; whatsapp: number; email: number } | null> {
  const s = await staff(slug)
  if (!s.can('customers') && !s.can('discounts')) return null
  return tenant(s.store.id, async (q) => { const rules = x.audience ? (await rulesOf(q, s.store.id, String(x.audience)))?.rules : cleanRules(x.rules); return rules ? sizeOf(q, s.store.id, rules) : null })
}
/** "2026-12-31T18:00" typed in India → the exact moment. */
const when = (v: string) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v) ? new Date(`${v}:00+05:30`) : null)
export async function putCampaign(slug: string, id: number | null, _: State, f: FormData): Promise<State> {
  let to = ''
  const r = await attempt(async () => {
    const s = await edit(slug, 'discounts'), then = str(f, 'then'), at = when(str(f, 'send_at'))
    if (then === 'plan' && (!at || at < new Date())) throw new UserError('Choose a time in the future.', 'send_at')
    const c = await tenant(s.store.id, (q) => saveCampaign(q, s.store.id, { name: str(f, 'name'), channel: str(f, 'channel') === 'whatsapp' ? 'whatsapp' : 'email', audience: str(f, 'audience'), subject: str(f, 'subject'), body: str(f, 'body'), image: str(f, 'image') || null, link: str(f, 'link'), button: str(f, 'button'), code: str(f, 'code') || null, template: str(f, 'template') || null }, id, s.actor))
    if (then === 'send' || then === 'plan') { const x = await startCampaign(s.store.id, c.id, then === 'plan' ? at : null); await tenant(s.store.id, (q) => audit(q, s.store.id, s.actor, then === 'send' ? 'sent' : 'planned', 'campaign', c.name, { people: x.people })); kick() }
    if (!id || then !== 'save') to = `/admin/${slug}/campaigns/${c.id}`; else refresh()
    return 'Saved'
  })
  if (to) redirect(to)
  return r
}
export async function haltCampaign(slug: string, _: State, f: FormData): Promise<State> { return attempt(async () => { const s = await edit(slug, 'discounts'); await tenant(s.store.id, (q) => stopCampaign(q, s.store.id, int(f, 'id'))); refresh(); return 'Stopped. What has already gone out cannot be called back.' }) }
export async function dropCampaign(slug: string, id: number): Promise<State> { let ok = false; const r = await attempt(async () => { const s = await edit(slug, 'discounts'); await tenant(s.store.id, (q) => q`delete from campaigns where store_id = ${s.store.id} and id = ${id} and status = 'draft'`); ok = true }); if (ok) redirect(`/admin/${slug}/campaigns`); return r }
export async function copyCampaign(slug: string, _: State, f: FormData): Promise<State> { let to = 0; const r = await attempt(async () => { const s = await edit(slug, 'discounts'); to = await tenant(s.store.id, async (q) => (await q`insert into campaigns (store_id, name, channel, audience, subject, body, image, link, button, code, template, actor) select store_id, left(name || ' (copy)', 80), channel, audience, subject, body, image, link, button, code, template, ${s.actor} from campaigns where store_id = ${s.store.id} and id = ${int(f, 'id')} returning id`)[0]?.id ?? 0) }); if (to) redirect(`/admin/${slug}/campaigns/${to}`); return r }
export async function putAuto(slug: string, kind: AutoKind, _: State, f: FormData): Promise<State> {
  return attempt(async () => { const s = await edit(slug, 'discounts'), on = flag(f, 'enabled'); await tenant(s.store.id, async (q) => { await saveAuto(q, s.store.id, { kind, enabled: on, days: int(f, 'days'), subject: str(f, 'subject'), body: str(f, 'body'), code: str(f, 'code') || null }); await audit(q, s.store.id, s.actor, on ? 'turned on' : 'saved', 'automatic message', AUTOS[kind].label) }); refresh(); return on ? `${AUTOS[kind].label} is on` : 'Saved, and off' })
}
