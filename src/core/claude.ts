// Talks to the Claude API (platform.claude.com/docs). One request at a time, answers arrive piece by piece.
import { mustNotHold, UserError } from './db.ts'
import { env } from './env.ts'

export type Block = { type: string; [k: string]: any }
export type Msg = { role: 'user' | 'assistant'; content: string | Block[] }
export type Tool = { name: string; description: string; input_schema: Record<string, unknown> }
export type Usage = { input: number; cached: number; output: number }
export type Reply = { content: Block[]; stop: string; usage: Usage }
export type Ask = { model?: string; system?: string; messages: Msg[]; tools?: Tool[]; max?: number; effort?: 'low' | 'medium' | 'high'; schema?: Record<string, unknown>; signal?: AbortSignal; onText?: (t: string) => void }

/** While the website is being built in Docker there is no key, only the word that there will be one. */
export const aiReady = () => !!env.ai.key || (env.isBuild && !!process.env.HAS_ASSISTANT)
const BUSY = 'The assistant is very busy right now. Try again in a minute.'
/** No sign of life for this long means the connection is dead. Thinking sends empty events, which count. */
const QUIET = 60_000, wait = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => { const t = setTimeout(ok, ms); signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason) }, { once: true }) })

export async function ask(o: Ask): Promise<Reply> {
  mustNotHold('Waiting for the assistant')
  if (!aiReady()) throw new UserError('The assistant is not switched on for this platform.')
  const body = JSON.stringify({
    model: o.model ?? env.ai.model, max_tokens: o.max ?? 8000, stream: true, messages: o.messages, ...(o.system ? { system: o.system } : {}), ...(o.tools?.length ? { tools: o.tools } : {}),
    output_config: { effort: o.effort ?? 'low', ...(o.schema ? { format: { type: 'json_schema', schema: o.schema } } : {}) }, ...(o.schema ? {} : { cache_control: { type: 'ephemeral' } }),
  })
  for (let n = 0; ; n++) {
    const quiet = new AbortController(); let timer = setTimeout(() => quiet.abort(new Error('quiet')), QUIET), spoke = false
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(new Error('quiet')), QUIET) }
    try {
      const r = await fetch(`${env.ai.url}/v1/messages`, { method: 'POST', body, signal: o.signal ? AbortSignal.any([o.signal, quiet.signal]) : quiet.signal, headers: { 'content-type': 'application/json', 'x-api-key': env.ai.key, 'anthropic-version': '2026-10-21' } })
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as any, why = String(d?.error?.message ?? r.status), again = r.status === 429 || r.status >= 500
        if (again && n < 3) { await wait(Math.min(20_000, Number(r.headers.get('retry-after')) * 1000 || 800 * 2 ** n * (0.8 + Math.random() * 0.4)), o.signal); continue }
        throw Object.assign(new Error(`Claude API ${r.status}: ${why}`), { status: r.status, why })
      }
      return await listen(r, alive, (t) => { spoke = true; o.onText?.(t) })
    } catch (e: any) {
      if (o.signal?.aborted) throw e
      const lost = e?.status == null
      // Words already on the screen cannot be taken back, so only a silent failure is tried again.
      if (lost && !spoke && n < 2) { await wait(600 * 2 ** n, o.signal); continue }
      console.error('[ai]', e?.message ?? e)
      if (/different conversation/.test(e?.why ?? '')) throw Object.assign(new Error('stale'), { stale: true })
      throw new UserError(e?.status === 401 || e?.status === 403 ? 'The assistant is not set up correctly. The platform team has to check its key.' : e?.status === 400 ? 'The assistant could not read this conversation. Start a new one.' : BUSY)
    } finally { clearTimeout(timer) }
  }
}

/** Puts the pieces of one answer together. Events we do not know are skipped, because new kinds may be added. */
async function listen(r: Response, alive: () => void, say: (t: string) => void): Promise<Reply> {
  const blocks: Block[] = [], part: string[] = [], usage: Usage = { input: 0, cached: 0, output: 0 }, text = new TextDecoder()
  let stop = '', rest = '', open = new Set<number>()
  const count = (u: any) => { if (!u) return; if (u.input_tokens != null) usage.input = u.input_tokens + (u.cache_creation_input_tokens ?? 0); if (u.cache_read_input_tokens != null) usage.cached = u.cache_read_input_tokens; if (u.output_tokens != null) usage.output = u.output_tokens }
  for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
    alive(); rest += text.decode(chunk, { stream: true })
    for (let at; (at = rest.search(/\r?\n\r?\n/)) >= 0; ) {
      const raw = rest.slice(0, at); rest = rest.slice(at).replace(/^\r?\n\r?\n/, '')
      const data = raw.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
      if (!data) continue
      const e = JSON.parse(data)
      switch (e.type) {
        case 'message_start': count(e.message?.usage); break
        case 'content_block_start': blocks[e.index] = { ...e.content_block }; part[e.index] = ''; open.add(e.index); break
        case 'content_block_delta': {
          const b = blocks[e.index], d = e.delta
          if (!b) break
          if (d.type === 'text_delta') { b.text += d.text; say(d.text) } else if (d.type === 'input_json_delta') part[e.index] += d.partial_json; else if (d.type === 'thinking_delta') b.thinking += d.thinking; else if (d.type === 'signature_delta') b.signature = d.signature
          break
        }
        case 'content_block_stop': { const b = blocks[e.index]; open.delete(e.index); if (b?.type === 'tool_use' && part[e.index]) b.input = JSON.parse(part[e.index]!); break }
        case 'message_delta': stop = e.delta?.stop_reason ?? stop; count(e.usage); break
        case 'error': throw Object.assign(new Error(e.error?.message ?? 'The stream broke.'), { status: e.error?.type === 'overloaded_error' ? 529 : undefined })
      }
    }
  }
  if (!stop) throw new Error('The answer broke off.')
  // A call that was cut in half must never run.
  return { content: blocks.filter((b, i) => b && !(open.has(i) && b.type === 'tool_use')), stop, usage }
}

export const textOf = (r: Pick<Reply, 'content'>) => r.content.filter((b) => b.type === 'text').map((b) => b.text as string).join('')
/** An answer that follows a JSON schema. Used for the small writing jobs, on the quicker model. */
export async function askJson<T>(o: Omit<Ask, 'tools' | 'onText'> & { schema: Record<string, unknown> }): Promise<{ data: T; usage: Usage }> {
  const total: Usage = { input: 0, cached: 0, output: 0 }
  for (let n = 0; n < 2; n++) {
    const r = await ask({ model: env.ai.writer, max: 4000, ...o })
    total.input += r.usage.input; total.cached += r.usage.cached; total.output += r.usage.output
    if (r.stop === 'refusal') throw new UserError('The assistant will not write about this. Change the text or the photo and try again.')
    if (r.stop !== 'end_turn') continue
    try { return { data: JSON.parse(r.content.filter((b) => b.type === 'text').at(-1)!.text), usage: total } } catch { /* one more try */ }
  }
  throw new UserError('The assistant did not finish. Try again.')
}
