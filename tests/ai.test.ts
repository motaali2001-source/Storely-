// The assistant, AI shopping, the API, webhooks, notices and phone notifications. Claude, the push service and the other software are stand-ins on this machine.
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentShop, ucpProfile } from '#core/agents.ts'
import { aiLeft, readChat, talk, type Said, type Who } from '#core/assistant.ts'
import { changePrices, planPrices } from '#core/catalog.ts'
import { hmacB64 } from '#core/crypto.ts'
import { db, tenant } from '#core/db.ts'
import { env } from '#core/env.ts'
import { handlers, tick } from '#core/handlers.ts'
import { hookSecret, saveHook, tryHook } from '#core/hooks.ts'
import { runJobs } from '#core/jobs.ts'
import { dropKey, makeKey, whoseKey } from '#core/keys.ts'
import { mcp, MODERN } from '#core/mcp.ts'
import { checkUrl, privateIp } from '#core/net.ts'
import { freshCount, noticesFor, seenAll } from '#core/notices.ts'
import { placeOrder } from '#core/orders.ts'
import { encrypt, pushKey, pushTo, saveSub } from '#core/push.ts'
import { openapi, rest, ROUTES } from '#core/rest.ts'
import { storeById } from '#core/stores.ts'
import { runTool, schemaOf, TOOLS } from '#core/tools.ts'
import type { Store } from '#core/types.ts'
import { addProduct, makeStore, order, stockOf, variantId } from './helpers.ts'

let store: Store, user: { id: number; name: string }, outlet: number, web: Server, base = ''
type Hit = { path: string; headers: IncomingHttpHeaders; body: Buffer }
const hits: Hit[] = [], script: object[][] = []; let answerWith = 200
/** One Claude answer, as the server-sent events the real API sends. */
const sse = (blocks: any[], stop: string) => [{ type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 1 } } }, { type: 'ping' }, ...blocks.flatMap((b, index) => (b.type === 'text' ? [{ type: 'content_block_start', index, content_block: { type: 'text', text: '' } }, ...b.text.match(/.{1,7}/gs).map((text: string) => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } })), { type: 'content_block_stop', index }]
  : b.type === 'thinking' ? [{ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } }, { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: '' } }, { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: b.signature } }, { type: 'content_block_stop', index }]
    : [{ type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } }, ...JSON.stringify(b.input).match(/.{1,9}/gs)!.map((partial_json) => ({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } })), { type: 'content_block_stop', index }])), { type: 'something_new' }, { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 42 } }, { type: 'message_stop' }]
beforeAll(async () => {
  const m = await makeStore('Assist'); store = m.store; user = m.user; outlet = m.outletId; process.env.ALLOW_PRIVATE_CALLS = '1'; process.env.MAIL_TO_LOG = '1'
  await db`update plans set ai_limit = 20 where id = ${store.plan_id}`
  web = createServer((req, res) => { const parts: Buffer[] = []; req.on('data', (c) => parts.push(c)); req.on('end', () => {
    hits.push({ path: req.url!, headers: req.headers, body: Buffer.concat(parts) })
    if (req.url === '/v1/messages') { const next = script.shift(); if (!next) { res.writeHead(500); return res.end('{}') } if ('status' in next[0]!) { res.writeHead((next[0] as any).status, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: (next[0] as any).message } })) } res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const e of next) res.write(`event: ${(e as any).type}\ndata: ${JSON.stringify(e)}\n\n`); return res.end() }
    res.writeHead(answerWith); res.end('ok')
  }) }).listen(0, '127.0.0.1'); await new Promise((r) => web.once('listening', r)); base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  env.ai.key = 'test-key'; env.ai.url = base
})
afterAll(() => { web.close(); env.ai.key = '' })
const touched: number[] = [], who = (over: Partial<Who> = {}): Who => ({ store, userId: user.id, name: 'Riya Sen', role: 'owner', actor: 'Riya Sen', can: () => true, touch: (t) => { touched.push(...(t.products ?? [])) }, ...over })
const go = async (w: Who, o: object) => { const said: Said[] = [], r = await talk(w, { ...o, emit: (e: Said) => said.push(e) } as any); return { ...r, said, text: said.filter((e) => e.t === 'text').map((e: any) => e.d).join('') } }
const sent = () => JSON.parse(hits.filter((h) => h.path === '/v1/messages').at(-1)!.body.toString())
const jobs = async () => { for (let i = 0; i < 4; i++) await runJobs(handlers(), { budgetMs: 5000 }) }

describe('assistant', () => {
  let chat = 0, product = 0
  it('looks a number up, answers in pieces, and sends its thinking back untouched', async () => {
    product = (await addProduct(store, outlet, { title: 'Blue kurta', price: 100000, stock: 4 })).id
    script.push(sse([{ type: 'thinking', signature: 'sig-1' }, { type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'tu_1', name: 'find_products', input: { text: 'kurta' } }], 'tool_use'), sse([{ type: 'text', text: 'You have one kurta at ₹1,000.' }], 'end_turn'))
    const r = await go(who(), { text: 'What kurtas do I have?', page: '/products' }); chat = r.chatId
    expect(r.text).toBe('Let me look.You have one kurta at ₹1,000.'); expect(r.said.map((e) => e.t)).toContain('doing')
    const b = sent(); expect(hits.at(-1)!.headers['anthropic-version']).toBe('2026-10-21'); expect(b.model).toBe('claude-sonnet-5-6'); expect(b.stream).toBe(true); expect(b.tool_choice).toBeUndefined(); expect(b.temperature).toBeUndefined()
    expect(b.messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']); expect(b.messages[1].content[0]).toEqual({ type: 'thinking', thinking: '', signature: 'sig-1' })
    const back = b.messages[2].content[0]; expect(back.tool_use_id).toBe('tu_1'); expect(JSON.parse(back.content).products[0]).toMatchObject({ id: product, title: 'Blue kurta', price: 1000, pieces_in_stock: 4 }); expect(b.messages[0].content[0].text).toContain('/products open')
    expect(await aiLeft(store)).toEqual({ limit: 20, used: 1, left: 19 }); expect((await db`select input, cached, output from ai_usage where store_id = ${store.id}`)[0]).toEqual({ input: 200, cached: 100, output: 84 })
  })
  it('changes nothing until a person says yes, and then does exactly what the card said', async () => {
    script.push(sse([{ type: 'text', text: 'Here is the change.' }, { type: 'tool_use', id: 'tu_2', name: 'change_prices', input: { product_ids: [product], percent: -10, keep_old_price_as_mrp: true } }], 'tool_use'))
    const a = await go(who(), { chatId: chat, text: '10% off kurtas' }), ask = a.said.find((e) => e.t === 'ask') as any
    expect(ask.action).toMatchObject({ title: 'Change 1 price', lines: ['Blue kurta: ₹1,000 to ₹900'], status: 'waiting' }); expect((await db`select price from products where id = ${product}`)[0]!.price).toBe(100000)
    script.push(sse([{ type: 'text', text: 'Done.' }], 'end_turn'))
    const b = await go(who(), { chatId: chat, decide: { id: ask.action.id, ok: true } }); expect(b.text).toBe('Done.')
    expect((await db`select price, mrp from products where id = ${product}`)[0]).toEqual({ price: 90000, mrp: 100000 }); expect(touched).toContain(product); expect(sent().messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_2' })
    expect((await db`select actor, action from audit_log where store_id = ${store.id} and entity = 'product' order by id desc limit 1`)[0]).toEqual({ actor: 'Riya Sen, with the assistant', action: 'changed prices of' })
    // Pressing the button twice cannot take 10% off twice.
    await go(who(), { chatId: chat, decide: { id: ask.action.id, ok: true } }); expect((await db`select price from products where id = ${product}`)[0]!.price).toBe(90000)
    expect((await aiLeft(store)).used).toBe(2)
  })
  it('tells Claude about a no, and about someone who writes something else instead', async () => {
    script.push(sse([{ type: 'tool_use', id: 'tu_3', name: 'switch_offer', input: { id: 999, on: false } }], 'tool_use'), sse([{ type: 'text', text: 'There is no such offer.' }], 'end_turn'))
    expect((await go(who(), { chatId: chat, text: 'Turn off offer 999' })).text).toBe('There is no such offer.'); expect(sent().messages.at(-1).content[0]).toMatchObject({ is_error: true, content: 'There is no offer with this number.' })
    script.push(sse([{ type: 'tool_use', id: 'tu_4', name: 'set_stock', input: { items: [{ variant_id: await variantId(store, product), pieces: 50 }] } }, { type: 'tool_use', id: 'tu_5', name: 'collections', input: {} }], 'tool_use'))
    const w = await go(who(), { chatId: chat, text: 'Set stock to 50' }); expect((w.said.find((e) => e.t === 'ask') as any).action.lines[0]).toBe('Blue kurta, Main shop: 4 to 50')
    script.push(sse([{ type: 'text', text: 'All right, 40.' }], 'end_turn')); await go(who(), { chatId: chat, text: 'No, 40 is right' })
    const last = sent().messages.at(-1).content; expect(last.map((x: any) => x.tool_use_id ?? x.type)).toEqual(['tu_5', 'tu_4', 'text', 'text']); expect(last[1].content).toMatch(/did not say yes/); expect(await stockOf(store, await variantId(store, product))).toBe(4)
    const c = (await readChat(store.id, user.id, chat))!; expect(c.title).toBe('What kurtas do I have?'); expect(c.items[0]).toEqual({ who: 'you', parts: [{ t: 'text', text: 'What kurtas do I have?' }] }); expect(c.items.flatMap((i) => i.parts).filter((p) => p.t === 'action').map((p: any) => p.action.status)).toEqual(['done', 'declined']); expect(await readChat(store.id, user.id + 1, chat)).toBeNull()
  })
  it('keeps to the role of the person, whatever Claude asks for', async () => {
    script.push(sse([{ type: 'tool_use', id: 'tu_6', name: 'find_customers', input: {} }], 'tool_use'), sse([{ type: 'text', text: 'You may not see customers.' }], 'end_turn'))
    const packer = who({ role: 'fulfilment', can: (p) => ['orders', 'delivery'].includes(p) }); await go(packer, { text: 'Who are my customers?' })
    const b = sent(); expect(b.tools.map((t: any) => t.name)).not.toContain('find_customers'); expect(b.tools.map((t: any) => t.name)).toContain('find_orders'); expect(b.messages.at(-1).content[0]).toMatchObject({ is_error: true }); expect(b.messages.at(-1).content[0].content).toMatch(/role of this person/)
  })
  it('waits and tries again when Claude is busy, and gives the answer back when it fails', async () => {
    const used = (await aiLeft(store)).used, log = vi.spyOn(console, 'error').mockImplementation(() => {})
    script.push([{ status: 529, message: 'Overloaded' }], sse([{ type: 'text', text: 'Here I am.' }], 'end_turn')); expect((await go(who(), { text: 'Hello?' })).text).toBe('Here I am.'); expect((await aiLeft(store)).used).toBe(used + 1)
    script.push([{ status: 400, message: 'bad' }]); await expect(go(who(), { text: 'Again' })).rejects.toThrow(/Start a new one/); expect((await aiLeft(store)).used).toBe(used + 1)
    script.push(sse([{ type: 'text', text: 'Half' }], 'refusal')); expect((await go(who(), { text: 'Something odd' })).text).toContain('I cannot help with that'); log.mockRestore()
  })
  it('carries a conversation over when its beginning no longer matches', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {}); script.push([{ status: 400, message: 'thinking block is bound to a different conversation' }], sse([{ type: 'text', text: 'Still here.' }], 'end_turn'))
    expect((await go(who(), { chatId: chat, text: 'And now?' })).text).toBe('Still here.'); const b = sent(); expect(b.messages.length).toBe(1); expect(b.messages[0].content[0].text).toContain('Person: And now?'); expect(b.messages[0].content[0].text).toContain('You used find_products'); expect(JSON.stringify(b.messages)).not.toContain('sig-1'); log.mockRestore()
  })
  it('stops at the limit of the plan, even with ten tabs open', async () => {
    await db`update plans set ai_limit = 1 where id = ${store.plan_id}`; await db`update ai_usage set answers = 0 where store_id = ${store.id}`; for (let i = 0; i < 5; i++) script.push(sse([{ type: 'text', text: 'ok' }], 'end_turn'))
    const r = await Promise.allSettled(Array.from({ length: 5 }, () => go(who(), { text: 'Hi' }))); expect(r.filter((x) => x.status === 'fulfilled').length).toBe(1); expect(String((r.find((x) => x.status === 'rejected') as any).reason.message)).toMatch(/used all 1 answers|used all/); script.length = 0
    await db`update plans set ai_limit = 0 where id = ${store.plan_id}`; await expect(go(who(), { text: 'Hi' })).rejects.toThrow(/not part of your plan/); await db`update plans set ai_limit = 500 where id = ${store.plan_id}`
  })
  it('has a readable schema for every tool, and every tool that reads really runs', async () => {
    for (const [name, t] of Object.entries(TOOLS)) { const s = schemaOf(t) as any; expect([name, s.type, s.additionalProperties]).toEqual([name, 'object', false]); expect(t.about.length).toBeGreaterThan(40) }
    await placeOrder(store, await order(store, [{ v: await variantId(store, product), q: 1 }])); const ctx = { store, actor: 'test', can: () => true, touch: () => {} }, [o] = await db`select number, customer_id from orders where store_id = ${store.id} limit 1`
    const input: Record<string, object> = { shop_numbers: { days: 7 }, profit: { days: 30 }, order: { number: o!.number }, product: { id: product }, find_orders: { text: 'asha', from: '2026-01-01', needs_attention: false }, find_products: { stock: 'low', order_by: 'slowest' }, find_customers: { group: 'fresh', text: 'asha' } }
    for (const [name, t] of Object.entries(TOOLS)) if (!t.preview) expect([name, typeof (await runTool(ctx, name, input[name] ?? {}))]).toEqual([name, 'object'])
    expect(await runTool(ctx, 'find_orders', { text: 'asha' })).toMatchObject({ found: 1, orders: [{ total: 960, status: 'New' }] }); await expect(runTool(ctx, 'find_orders', { limit: 5000 })).rejects.toThrow(/limit/); await expect(runTool(ctx, 'constructor', {})).rejects.toThrow(/no tool/)
  })
})

describe('prices for many products', () => {
  it('shows and saves the same new prices, rounds to 9, and keeps the old price as MRP only when it was higher', async () => {
    const p = await addProduct(store, outlet, { title: 'Sizes', variants: [{ o1: 'S', price: 123400 }, { o1: 'M', price: 150000, mrp: 200000 }], options: [{ name: 'Size', values: ['S', 'M'] }] }), rule = { productIds: [p.id], percent: -15, ends9: true, keepOld: true }
    const plan = await tenant(store.id, (q) => planPrices(q, store.id, rule)); expect(plan.map((m) => [m.price, m.to, m.toMrp])).toEqual([[123400, 104900, 123400], [150000, 127900, 200000]])
    await tenant(store.id, (q) => changePrices(q, store.id, rule)); expect((await db`select price, mrp from variants where product_id = ${p.id} order by position`).map((v) => [v.price, v.mrp])).toEqual([[104900, 123400], [127900, 200000]])
    await tenant(store.id, (q) => changePrices(q, store.id, { productIds: [p.id], set: 250000 })); expect((await db`select price, mrp from variants where product_id = ${p.id} order by position`).map((v) => [v.price, v.mrp])).toEqual([[250000, null], [250000, null]])
    await expect(tenant(store.id, (q) => planPrices(q, store.id, { productIds: [p.id] }))).rejects.toThrow(/percentage or a new price/)
  })
})

describe('shopping from AI apps', () => {
  const shop = () => agentShop({ ...store, url: 'https://assist.example', outlets: [], collections: [] } as any, { ip: '1.2.3.4' })
  const call = async (body: any, headers: Record<string, string> = {}) => { const r = await mcp(new Request('https://assist.example/mcp', { method: 'POST', headers: { 'content-type': 'application/json', host: 'assist.example', ...headers }, body: JSON.stringify(body) }), shop()); return { status: r.status, body: r.status === 202 ? null : await r.json() } }
  const modern = (method: string, params: any = {}, name?: string) => call({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} } } }, { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) })
  it('speaks the newest protocol and the older ones', async () => {
    const d = await modern('server/discover'); expect(d.body.result).toMatchObject({ resultType: 'complete', capabilities: { tools: {} } }); expect(d.body.result.supportedVersions[0]).toBe(MODERN)
    const l = await modern('tools/list'); expect(l.body.result.tools.map((t: any) => t.name)).toEqual(['search_catalog', 'lookup_catalog', 'get_product', 'check_delivery', 'about_shop', 'make_bag', 'track_order']); expect(l.body.result.cacheScope).toBe('public')
    const i = await call({ jsonrpc: '2.0', id: 'a', method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-ai' } } }); expect(i.body.result.protocolVersion).toBe('2025-06-18'); expect(i.body.result.resultType).toBeUndefined(); expect((await call({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
  })
  it('refuses what the protocol says to refuse', async () => {
    const one = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'about_shop', _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } } }
    expect((await call(one, { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': 'make_bag' })).body.error.code).toBe(-32020); expect((await call(one, { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/list', 'mcp-name': 'about_shop' })).body.error.code).toBe(-32020)
    const v = await call({ ...one, params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } } }, { 'mcp-protocol-version': '2030-01-01' }); expect([v.status, v.body.error.code]).toEqual([400, -32022]); const m = await modern('resources/list'); expect([m.status, m.body.error.code]).toEqual([404, -32601])
    expect((await call(one, { origin: 'http://evil.example' })).status).toBe(403); expect((await call(one, { origin: 'null' })).status).toBe(403); expect((await call([one])).body.error.code).toBe(-32600)
  })
  it('searches, opens a product, and fills a bag that the shop\'s own checkout opens', async () => {
    const p = await addProduct(store, outlet, { title: 'Marigold silk saree', price: 450000, stock: 2, variants: [{ o1: 'Red', price: 450000, sku: 'SAR-R', stock: { [outlet]: 2 } }, { o1: 'Blue', price: 470000, sku: 'SAR-B', stock: { [outlet]: 0 } }], options: [{ name: 'Colour', values: ['Red', 'Blue'] }] })
    const s = (await modern('tools/call', { name: 'search_catalog', arguments: { meta: { 'ucp-agent': { profile: 'https://x.example' } }, query: 'silk sari', filters: { price: { max: 500000 } } } }, 'search_catalog')).body.result
    expect(s.structuredContent.ucp.version).toBe('2026-08-25'); expect(s.structuredContent.products[0]).toMatchObject({ id: `p${p.id}`, price_range: { min: { amount: 450000, currency: 'INR' }, max: { amount: 470000 } }, description: { plain: expect.any(String) } }); expect(s.structuredContent.products[0].variants.map((v: any) => v.availability.available)).toEqual([true, false]); expect(s.content[0].text).toContain('₹4,500')
    expect((await modern('tools/call', { name: 'search_catalog', arguments: { catalog: { query: 'silk saree', filters: { price: { max: 10000 } } } } }, 'search_catalog')).body.result.structuredContent.products).toEqual([])
    const look = (await modern('tools/call', { name: 'lookup_catalog', arguments: { ids: ['SAR-B', `p${p.id}`, 'nope', 'https://assist.example/p/marigold-silk-saree'] } }, 'lookup_catalog')).body.result.structuredContent; expect(look.products.length).toBe(1); expect(look.products[0].variants[0].inputs.map((i: any) => i.match)).toEqual(['exact', 'featured', 'featured']); expect(look.messages).toEqual([{ type: 'info', code: 'not_found', content: 'nope' }])
    const g = (await modern('tools/call', { name: 'get_product', arguments: { id: `p${p.id}`, selected: [{ name: 'Colour', label: 'blue' }] } }, 'get_product')).body.result.structuredContent.product; expect(g.variants.length).toBe(1); expect(g.options[0].values).toEqual([{ label: 'Red', exists: true, available: true }, { label: 'Blue', exists: true, available: false }]); expect((await modern('tools/call', { name: 'get_product', arguments: { id: 'p999999' } }, 'get_product')).body.result.structuredContent.ucp.status).toBe('error')
    const red = await variantId(store, p.id), bag = (await modern('tools/call', { name: 'make_bag', arguments: { items: [{ variant_id: `v${red}`, quantity: 1 }], code: 'NOPE' } }, 'make_bag')).body.result; expect(bag.structuredContent.checkout_url).toMatch(/^https:\/\/assist\.example\/cart\?restore=[\w-]+&s=[\w-]+&utm_source=ai-app$/); expect(bag.content[0].text).toContain('could not find that code')
    const t = /restore=([\w-]+)/.exec(bag.structuredContent.checkout_url)![1]!; expect((await db`select lines from carts where store_id = ${store.id} and token = ${t}`)[0]!.lines).toEqual([{ v: red, q: 1 }])
    expect((await modern('tools/call', { name: 'check_delivery', arguments: { pincode: '700001' } }, 'check_delivery')).body.result.structuredContent.delivers).toBe(true); expect((await modern('tools/call', { name: 'about_shop', arguments: {} }, 'about_shop')).body.result.structuredContent.ways_to_pay).toContain('Pay on delivery')
  })
  it('tells about an order only to someone who knows its number and phone', async () => {
    const [o] = await db`select number from orders where store_id = ${store.id} order by id limit 1`, ask = (phone: string) => modern('tools/call', { name: 'track_order', arguments: { number: String(o!.number), phone } }, 'track_order'); expect((await ask('98300 11223')).body.result.structuredContent.status).toBe('New'); const no = (await ask('98300 11224')).body.result; expect(no.isError).toBe(true); expect(JSON.stringify(no)).not.toContain('kurta')
  })
  it('publishes a profile that points at its own address', () => { const p = ucpProfile('https://assist.example').ucp; expect(p.services['dev.ucp.shopping'][0]!.endpoint).toBe('https://assist.example/mcp'); expect(Object.keys(p.capabilities)).toHaveLength(2) })
})

describe('API', () => {
  let key = ''; const call = async (method: string, path: string, body?: object, headers: Record<string, string> = {}, k = key) => rest(new Request(`http://x/api/v1${path}`, { method, headers: { ...(k ? { authorization: `Bearer ${k}` } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), path.split('?')[0]!, () => {}) as Promise<{ status: number; body: any; headers?: any }>
  it('opens only with a live key, and only what the key may do', async () => {
    const m = await tenant(store.id, (q) => makeKey(q, store.id, { name: 'Till', perms: ['orders', 'products', 'staff', 'payments'], days: null, actor: 'Riya' })); key = m.key; expect((await whoseKey(key))!.perms).toEqual(['orders', 'products']); expect(JSON.stringify(await db`select * from api_keys where store_id = ${store.id}`)).not.toContain(key)
    expect((await call('GET', '/store', undefined, {}, '')).status).toBe(401); expect((await call('GET', '/store', undefined, {}, `${key}x`)).status).toBe(401); expect((await call('GET', '/store')).body.key.may).toEqual(['orders', 'products']); expect((await call('GET', '/customers')).status).toBe(403); expect((await call('PUT', '/orders')).status).toBe(405); expect((await call('GET', '/nothing')).status).toBe(404)
  })
  it('adds, changes, stocks and pages through products', async () => {
    const p = (await call('POST', '/products', { title: 'API lamp', status: 'active', options: [{ name: 'Size', values: ['S', 'L'] }], variants: [{ options: ['S'], price: 50000, sku: 'L-S' }, { options: ['L'], price: 70000, sku: 'L-L' }], attributes: { Material: 'Clay' } })); expect(p.status).toBe(201); expect(p.body.variants.map((v: any) => [v.title, v.price])).toEqual([['S', 50000], ['L', 70000]])
    expect((await call('PATCH', `/products/${p.body.id}`, { title: 'Clay lamp', brand: null })).body).toMatchObject({ title: 'Clay lamp', attributes: { Material: 'Clay' } }); const st = (await call('POST', '/stock', { items: [{ sku: 'L-S', pieces: 7 }, { sku: 'L-L', change: 3 }, { sku: 'zzz', pieces: 1 }, { sku: 'L-S' }] })).body; expect(st.updated).toBe(2); expect(st.failed.map((f: any) => f.index)).toEqual([2, 3]); expect((await call('GET', `/products/${p.body.id}`)).body.stock).toBe(10)
    const a = (await call('GET', '/products?limit=2')).body, b = (await call('GET', `/products?limit=2&after=${a.next}`)).body; expect(a.data.length).toBe(2); expect(b.data.map((x: any) => x.id)).not.toContain(a.data[0].id); expect((await call('GET', '/products?after=zzz')).status).toBe(422); const bad = await call('POST', '/products', { title: 'x', variants: [{ price: -5 }] }); expect(bad.status).toBe(422); expect(bad.body.error.field).toBe('variants.0.price'); expect((await call('GET', '/products/999999')).status).toBe(404)
  })
  it('makes one order for one Idempotency-Key, ships it and cancels another', async () => {
    const [v] = await db`select id from variants where store_id = ${store.id} and sku = 'L-S'`, body = { items: [{ variant_id: v!.id, quantity: 2 }], name: 'Api Buyer', phone: '9830077777', address: { line1: '5 Lake Road', city: 'Kolkata', pincode: '700029' }, payment: 'cod', source: 'Amazon' }, H = { 'idempotency-key': 'abc' }
    const [a, b] = await Promise.all([call('POST', '/orders', body, H), call('POST', '/orders', body, H)]), ok = a.status === 201 ? a : b, other = ok === a ? b : a; expect(ok.status).toBe(201); expect([201, 409]).toContain(other.status); const again = await call('POST', '/orders', body, H); expect(again.body.number).toBe(ok.body.number); expect(again.headers['Idempotent-Replay']).toBe('true'); expect((await call('POST', '/orders', { ...body, name: 'Else' }, H)).status).toBe(422)
    expect(await stockOf(store, v!.id)).toBe(5); const s = (await call('POST', `/orders/${ok.body.number}/ship`, { courier: 'Delhivery', tracking_number: 'D1' })).body; expect(s.status).toBe('shipped'); expect(s.parcels[0]).toMatchObject({ courier: 'Delhivery', tracking_number: 'D1' }); expect((await call('POST', `/orders/${ok.body.number}/deliver`, {})).body.status).toBe('delivered'); expect((await call('POST', `/orders/${ok.body.number}/deliver`, {})).status).toBe(422)
    const c = (await call('POST', '/orders', body)).body; expect((await call('POST', `/orders/${c.number}/cancel`, { reason: 'Changed mind' })).body.status).toBe('cancelled'); expect(await stockOf(store, v!.id)).toBe(5); expect((await call('GET', '/orders?text=api%20buyer')).body.data.length).toBe(2)
  })
  it('reads and answers reviews, makes offers and reports the days', async () => {
    const [p] = await db`select id from products where store_id = ${store.id} limit 1`, [r] = await db`insert into reviews (store_id, product_id, name, stars, body) values (${store.id}, ${p!.id}, 'Mita', 2, 'The colour ran.') returning id`
    const l = (await call('GET', `/reviews?stars=2&product_id=${p!.id}`)).body.data; expect(l.length).toBe(1); expect(l[0]).toMatchObject({ id: r!.id, stars: 2, text: 'The colour ran.', reply: null }); expect((await call('GET', '/reviews?stars=5')).body.data.length).toBe(0); expect((await call('POST', `/reviews/${r!.id}/reply`, { text: 'Wash it cold. We are sending you a new one.' })).body.reply).toMatch(/new one/); expect((await call('POST', '/reviews/999999/reply', { text: 'x' })).status).toBe(422)
    expect((await call('GET', '/offers')).status).toBe(403); const mine = key; key = (await tenant(store.id, (q) => makeKey(q, store.id, { name: 'Office', perms: ['discounts', 'analytics', 'products'], days: 1, actor: 'Riya' }))).key
    const o = (await call('POST', '/offers', { code: 'api-10', kind: 'percent', percent: 10, usage_limit: 1 })).body; expect(o).toMatchObject({ code: 'API-10', percent: 10, amount: null, usage_limit: 1, active: true }); expect((await call('POST', '/offers', { code: 'API-10', kind: 'fixed', amount: 5000 })).status).toBe(422); expect((await call('POST', '/offers', { code: 'BAD', kind: 'percent' })).body.error.field).toBe('value'); expect((await call('PATCH', `/offers/${o.id}`, { active: false })).body.active).toBe(false); expect((await call('PATCH', '/offers/999999', { active: true })).status).toBe(404); expect((await call('GET', '/offers')).body.data.map((x: any) => x.code)).toContain('API-10')
    const d = (await call('GET', '/reports/days?days=7')).body; expect(d.data.length).toBe(7); expect(d.total.orders).toBe(d.data.reduce((a: number, x: any) => a + x.orders, 0)); expect(d.total.orders).toBeGreaterThan(0); expect((await call('GET', '/collections')).body.data).toBeInstanceOf(Array); key = mine
  })
  it('stops when the key is taken back, and describes itself fully', async () => {
    const d = openapi(); expect(Object.values(d.paths).flatMap((p) => Object.keys(p as object)).length).toBe(ROUTES.length); expect(new Set(Object.values(d.paths).flatMap((p) => Object.values(p as object).map((o: any) => o.operationId))).size).toBe(ROUTES.length); expect(JSON.stringify(d).length).toBeGreaterThan(8000)
    const [k] = await db`select id from api_keys where store_id = ${store.id}`; await tenant(store.id, (q) => dropKey(q, store.id, k!.id)); expect((await call('GET', '/store')).status).toBe(401)
  })
})

describe('webhooks', () => {
  it('tells an address about an order, signed so that nobody can fake it', async () => {
    const h = await tenant(store.id, (q) => saveHook(q, store.id, { url: `${base}/hook`, topics: ['order.placed', 'order.cancelled', 'nonsense', 'product.saved'] }, null)); hits.length = 0
    const p = await addProduct(store, outlet, { title: 'Hooked' }), o = await placeOrder(store, await order(store, [{ v: await variantId(store, p.id), q: 1 }], { name: 'Hook Person' })); await jobs()
    const mine = hits.filter((x) => x.path === '/hook'), one = mine.find((x) => x.body.toString().includes('order.placed'))!; expect(mine.some((x) => x.body.toString().includes('product.saved'))).toBe(true); const d = JSON.parse(one.body.toString()); expect(d.data).toMatchObject({ number: o.order.number, customer: { name: 'Hook Person', phone: '+919830011223' }, total: o.order.total })
    const key = (await tenant(store.id, (q) => hookSecret(q, store.id, h.id)))!; expect(key).toBe(h.secret); expect(one.headers['webhook-signature']).toBe(`v1,${hmacB64(Buffer.from(key.slice(6), 'base64'), `${one.headers['webhook-id']}.${one.headers['webhook-timestamp']}.${one.body}`)}`)
  })
  it('tries again after an error, and switches a dead address off', async () => {
    const [h] = await db`select id from webhooks where store_id = ${store.id}`; answerWith = 503; await tryHook(store.id, h!.id); await runJobs(handlers(), { budgetMs: 4000 }); const [s] = await db`select status, code, error from webhook_sends where store_id = ${store.id} order by id desc limit 1`; expect(s).toMatchObject({ status: 'waiting', code: 503 })
    answerWith = 200; await db`update jobs set run_at = now(), locked_until = null where store_id = ${store.id} and kind = 'hook.send' and done_at is null`; await jobs(); expect((await db`select status from webhook_sends where store_id = ${store.id} order by id desc limit 1`)[0]!.status).toBe('sent')
    answerWith = 500; await db`update webhooks set fails = 39 where id = ${h!.id}`; await tryHook(store.id, h!.id); await runJobs(handlers(), { budgetMs: 4000 }); expect((await db`select active from webhooks where id = ${h!.id}`)[0]!.active).toBe(false); expect((await noticesFor(store.id, user.id, () => true)).some((n) => n.kind === 'webhook')).toBe(true); answerWith = 200
  })
  it('costs nothing for a store without webhooks', async () => { const m = await makeStore('Quiet'); await addProduct(m.store, m.outletId); expect((await db`select count(*)::int as n from jobs where store_id = ${m.store.id} and kind = 'hook.fan'`)[0]!.n).toBe(0) })
  it('never calls a private address', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect([ip, privateIp(ip)]).toEqual([ip, true]); for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1']) expect([ip, privateIp(ip)]).toEqual([ip, false])
    delete process.env.ALLOW_PRIVATE_CALLS; for (const u of ['http://example.com', 'https://localhost/x', 'https://10.0.0.1/x', 'https://[::1]/', 'https://db.internal/', 'https://a:b@example.com/', 'nonsense']) expect(() => checkUrl(u)).toThrow(); expect(checkUrl('https://example.com/in').hostname).toBe('example.com'); process.env.ALLOW_PRIVATE_CALLS = '1'
  })
})

describe('the bell and the phone', () => {
  it('rings for a new order, only for people who handle orders, until they have seen it', async () => {
    const all = await noticesFor(store.id, user.id, () => true); expect(all.some((n) => n.kind === 'order' && n.title.startsWith('New order #'))).toBe(true); expect((await noticesFor(store.id, user.id, (p) => p === 'discounts')).length).toBe(0)
    const n = async () => (await tenant(store.id, (q) => freshCount(q, store.id, user.id, () => true)))[0]!.n; expect(await n()).toBeGreaterThan(0); await tenant(store.id, (q) => seenAll(q, store.id, user.id)); expect(await n()).toBe(0)
  })
  it('sends a message only that browser can read (RFC 8291), with a ticket the push service can check', async () => {
    const ec = createECDH('prime256v1'), pub = ec.generateKeys(), auth = randomBytes(16); await saveSub('user', user.id, null, { endpoint: `${base}/push/1`, keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') } }, 'test'); hits.length = 0
    await pushTo('user', [user.id], { title: 'নতুন অর্ডার', url: '/admin' }); await jobs(); const h = hits.find((x) => x.path === '/push/1')!, b = h.body, them = b.subarray(21, 21 + b[20]!), ikm = Buffer.from(hkdfSync('sha256', ec.computeSecret(them), auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, them]), 32)), salt = b.subarray(0, 16), key = (l: string, n: number) => Buffer.from(hkdfSync('sha256', ikm, salt, `Content-Encoding: ${l}\0`, n))
    const d = createDecipheriv('aes-128-gcm', key('aes128gcm', 16), key('nonce', 12)), data = b.subarray(21 + b[20]!); d.setAuthTag(data.subarray(-16)); const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]); expect(plain.at(-1)).toBe(2); expect(JSON.parse(plain.subarray(0, -1).toString())).toEqual({ title: 'নতুন অর্ডার', url: '/admin' })
    const [, t, k] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(String(h.headers.authorization))!, [head, claims, sig] = t!.split('.'), raw = Buffer.from(k!, 'base64url'); expect(k).toBe(pushKey()); expect(JSON.parse(Buffer.from(claims!, 'base64url').toString()).aud).toBe(base)
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig!, 'base64url'))).toBe(true)
    answerWith = 410; await pushTo('user', [user.id], { title: 'x', url: '/' }); await jobs(); expect((await db`select 1 from push_subs where subject_id = ${user.id} and kind = 'user'`).length).toBe(0); answerWith = 200
  })
  it('matches the example in RFC 8291', () => {
    // Appendix A of the RFC, with our own random key pair instead of the fixed one: the sizes and the layout must agree.
    const b = encrypt('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url')); expect(b.length).toBe(16 + 4 + 1 + 65 + 41 + 1 + 16); expect(b.subarray(0, 16).toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlw'); expect(b.readUInt32BE(16)).toBe(4096)
  })
  it('sums up yesterday once a day', async () => {
    await db`update orders set created_at = now() - interval '1 day' where store_id = ${store.id} and number = (select min(number) from orders where store_id = ${store.id})`; const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'UTC' }).format(new Date()))
    // A made-up time zone in which it is nine in the morning right now.
    const off = 9 - hour < -11 ? 33 - hour : 9 - hour, tz = `Etc/GMT${off <= 0 ? `+${-off}` : `-${off}`}`; await db`update stores set timezone = ${tz} where id = ${store.id}`
    for (let i = 0; i < 2; i++) { await db`delete from chores`; await tick() }
    expect((await db`select count(*)::int as n from jobs where store_id = ${store.id} and kind = 'day.brief'`)[0]!.n).toBe(1)
    await jobs(); await db`update stores set timezone = 'Asia/Kolkata' where id = ${store.id}`; store = (await storeById(store.id))!; const n = (await noticesFor(store.id, user.id, () => true)).find((x) => x.kind === 'day'); expect(n?.title).toMatch(/yesterday: ₹/)
  })
})
