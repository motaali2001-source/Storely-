import { readMedia } from '#core/media.ts'
export async function GET(_: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const key = (await params).key.join('/'), b = await readMedia(key)
  return b ? new Response(new Uint8Array(b), { headers: { 'Content-Type': key.endsWith('.jpg') ? 'image/jpeg' : 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable', 'CDN-Cache-Control': 'public, max-age=31536000', 'Netlify-CDN-Cache-Control': 'public, durable, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } }) : new Response('Not found', { status: 404 })
}
