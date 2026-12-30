// One shop for AI apps: https://shop.example/mcp
import { agentShop } from '#core/agents.ts'
import { limit } from '#core/auth.ts'
import { mcp, mcpOptions, mcpOther } from '#core/mcp.ts'
import { UserError } from '#core/db.ts'
import { getStore, parseSite } from '#web/data.ts'
import { ip } from '#web/session.ts'

type C = { params: Promise<{ site: string }> }
export async function POST(req: Request, { params }: C) {
  const s = await getStore(parseSite((await params).site).slug), from = await ip()
  if (!s || s.seo.hidden || !s.settings.agents || s.status === 'suspended') return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This shop does not answer AI apps.' } }, { status: 404 })
  try { await limit(`agent:${s.id}:${from}`, 300, 60) } catch (e) { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: e instanceof UserError ? e.message : 'Too many requests.' } }, { status: 429, headers: { 'Retry-After': '30' } }) }
  return mcp(req, agentShop(s as any, { ip: from }))
}
export const OPTIONS = () => mcpOptions()
export const GET = () => mcpOther()
export const DELETE = () => mcpOther()
