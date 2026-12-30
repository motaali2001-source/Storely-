import type { Img } from './types.ts'
/** Photos sent by a browser: only ones that came through our own upload, and only those of this store. Takes a list or its JSON. */
export function ownPhotos(storeId: number, x: unknown, max = 5): Img[] {
  if (typeof x === 'string') try { x = JSON.parse(x || '[]') } catch { return [] }
  const ok = new RegExp(`^(https://[^\\s"<>]+)?/(?:media/)?${storeId}/[\\w-]{20}$`)
  return (Array.isArray(x) ? x : []).filter((i) => typeof i?.src === 'string' && ok.test(i.src)).slice(0, max).map((i) => ({ src: i.src, w: Number(i.w) || 1, h: Number(i.h) || 1, tone: /^#[0-9a-f]{6}$/.test(i.tone) ? i.tone : undefined }))
}
