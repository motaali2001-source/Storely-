import { leaveNews } from '#core/marketing.ts'
import { getStore } from '#web/data.ts'
/** Gmail and others press "Unsubscribe" here on the reader's behalf. The signature in the address says whose name to take off. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const s = await getStore((await params).slug), p = new URL(req.url).searchParams
  return new Response(null, { status: s && (await leaveNews(s.id, Number(p.get('c')) || 0, p.get('s') ?? '')) ? 200 : 404 })
}
