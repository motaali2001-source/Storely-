'use server'
import { refresh } from 'next/cache'
import { json, tenant, UserError } from '#core/db.ts'
import { enqueue } from '#core/jobs.ts'
import { audit, updateStore } from '#core/stores.ts'
import { readTheme } from '#core/themes.ts'
import type { Theme } from '#core/types.ts'
import { attempt, kick, type State } from '#web/action.ts'
import { now, tag } from '#web/cache.ts'
import { edit } from '#web/session.ts'
/** Saves the draft only. Shoppers keep seeing the published look. */
export async function saveDraft(slug: string, theme: Theme): Promise<State> { return attempt(async () => { const s = await edit(slug, 'storefront'); if (JSON.stringify(theme).length > 200_000) throw new UserError('That is too much text for one page.'); await updateStore(s.store.id, { theme_draft: readTheme(theme) }) }) }
export async function publishTheme(slug: string, theme: Theme): Promise<State> {
  return attempt(async () => {
    const s = await edit(slug, 'storefront'), id = s.store.id, t = readTheme(theme)
    await tenant(id, async (q) => { await q`update stores set theme = ${json(t)}, theme_draft = null, seo = seo || ${json({ homeAt: new Date().toISOString() })} where id = ${id}`; await audit(q, id, s.actor, 'published', 'store design'); await enqueue(q, id, 'indexnow', { paths: ['/'] }) })
    now(tag.store(id), tag.slug(slug)); kick(); return 'Published. Your store has the new look.'
  })
}
export async function dropDraft(slug: string): Promise<State> { return attempt(async () => { const s = await edit(slug, 'storefront'); await tenant(s.store.id, (q) => q`update stores set theme_draft = null where id = ${s.store.id}`); refresh(); return 'Changes thrown away' }) }
export async function putLogo(slug: string, src: string): Promise<State> { return attempt(async () => { const s = await edit(slug, 'storefront'); if (src && !/^(\/media\/|https:\/\/)[\w\-./:%]+$/.test(src)) throw new UserError('Upload the logo again.'); await updateStore(s.store.id, { logo: src || null }); now(tag.store(s.store.id), tag.slug(slug)); return 'Logo saved' }) }
