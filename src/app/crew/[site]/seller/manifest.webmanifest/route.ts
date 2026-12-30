import { manifest } from '#crew/frame.tsx'
import { getStore, parseSite } from '#web/data.ts'
export async function GET(_: Request, { params }: { params: Promise<{ site: string }> }) { const { slug, base } = parseSite((await params).site), s = await getStore(slug); return s ? manifest(s.name, base, 'seller') : new Response('Not found', { status: 404 }) }
