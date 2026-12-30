// The Model Context Protocol over HTTP (modelcontextprotocol.io), revision 2026-07-28, and the older revisions many apps still speak.
// No sessions and no state: each request carries all it needs, so any server can answer it.
import { env } from './env.ts'

export const MODERN = '2026-07-28', OLDER = ['2025-11-25', '2025-06-18', '2025-03-26']
export type Out = { text: string; data?: unknown; bad?: boolean }
export type McpTool = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; readOnly?: boolean; destructive?: boolean }
export type McpServer = { name: string; title: string; instructions: string; shared: boolean; list: () => McpTool[]; call: (name: string, args: Record<string, unknown>) => Promise<Out | null>; onHello?: (client: string) => void }

const HEAD = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, mcp-protocol-version, mcp-method, mcp-name', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const out = (status: number, body: unknown) => new Response(body == null ? null : JSON.stringify(body), { status, headers: HEAD })
const fail = (status: number, id: unknown, code: number, message: string, data?: unknown) => out(status, { jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error: { code, message, ...(data === undefined ? {} : { data }) } })
/** Names with other letters travel as =?base64?…?= */
const plain = (v: string | null) => (v && /^=\?base64\?.*\?=$/.test(v) ? Buffer.from(v.slice(9, -2), 'base64').toString('utf8') : v)
/** Web pages may call us from anywhere over https. "null" and plain http from elsewhere are what an attack on a private network looks like. */
const originOk = (o: string | null, host: string | null) => { if (!o) return true; try { const u = new URL(o); return u.protocol === 'https:' || u.host === host || ['localhost', '127.0.0.1'].includes(u.hostname) } catch { return false } }

export const mcpOptions = () => out(204, null)
export const mcpOther = () => new Response('This address speaks the Model Context Protocol. Add it to an AI app such as Claude; it answers POST requests only.', { status: 405, headers: { ...HEAD, 'Content-Type': 'text/plain', Allow: 'POST, OPTIONS' } })

export async function mcp(req: Request, s: McpServer): Promise<Response> {
  if (!originOk(req.headers.get('origin'), req.headers.get('host'))) return fail(403, undefined, -32600, 'This origin may not call this server.')
  if (Number(req.headers.get('content-length') ?? 0) > 200_000) return fail(413, undefined, -32600, 'The request is too large.')
  let m: any
  try { m = JSON.parse(await req.text()) } catch { return fail(400, null, -32700, 'This is not valid JSON.') }
  if (!m || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(400, m?.id ?? null, -32600, 'Send one JSON-RPC 2.0 request at a time.')
  const h = req.headers, p = m.params ?? {}, meta = p._meta ?? {}, said = h.get('mcp-protocol-version'), inBody = meta['io.modelcontextprotocol/protocolVersion'], modern = inBody != null || said === MODERN || m.method === 'server/discover'
  if (m.id === undefined) return out(202, null)                       // a notification needs no answer
  if (modern) {
    if (said !== inBody) return fail(400, m.id, -32020, `Header mismatch: MCP-Protocol-Version is '${said}' but the body says '${inBody}'.`)
    if (inBody !== MODERN) return fail(400, m.id, -32022, `Protocol version ${inBody} is not supported.`, { supported: [MODERN, ...OLDER], requested: inBody })
    if (h.get('mcp-method') !== m.method) return fail(400, m.id, -32020, `Header mismatch: Mcp-Method is '${h.get('mcp-method')}' but the body says '${m.method}'.`)
    if (m.method === 'tools/call' && plain(h.get('mcp-name')) !== p.name) return fail(400, m.id, -32020, `Header mismatch: Mcp-Name is '${h.get('mcp-name')}' but the body says '${p.name}'.`)
  } else if (said && !OLDER.includes(said)) return fail(400, m.id, -32022, `Protocol version ${said} is not supported.`, { supported: [MODERN, ...OLDER], requested: said })

  const info = { name: s.name, title: s.title, version: '2.0.0', websiteUrl: env.appUrl }
  const ok = (result: Record<string, unknown>) => out(200, { jsonrpc: '2.0', id: m.id, result: modern ? { resultType: 'complete', ...result, _meta: { 'io.modelcontextprotocol/serverInfo': info } } : result })
  switch (m.method) {
    case 'server/discover': s.onHello?.(String(meta['io.modelcontextprotocol/clientInfo']?.name ?? '')); return ok({ supportedVersions: [MODERN, ...OLDER], capabilities: { tools: {} }, serverInfo: info, instructions: s.instructions, ttlMs: 3_600_000, cacheScope: s.shared ? 'public' : 'private' })
    case 'initialize': s.onHello?.(String(p.clientInfo?.name ?? '')); return ok({ protocolVersion: OLDER.includes(p.protocolVersion) ? p.protocolVersion : OLDER[0], capabilities: { tools: { listChanged: false } }, serverInfo: info, instructions: s.instructions })
    case 'ping': return ok({})
    case 'tools/list': return ok({ tools: s.list().map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false } })), ...(modern ? { ttlMs: 3_600_000, cacheScope: s.shared ? 'public' : 'private' } : {}) })
    case 'tools/call': {
      const r = typeof p.name === 'string' ? await s.call(p.name, p.arguments && typeof p.arguments === 'object' ? p.arguments : {}) : null
      if (!r) return fail(modern ? 400 : 200, m.id, -32602, `There is no tool called ${p.name}.`)
      return ok({ content: [{ type: 'text', text: r.text }], ...(r.data === undefined ? {} : { structuredContent: r.data }), ...(r.bad ? { isError: true } : {}) })
    }
    default: return fail(modern ? 404 : 200, m.id, -32601, `Method not found: ${m.method}`)
  }
}
