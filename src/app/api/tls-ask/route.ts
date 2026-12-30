import { tlsAllowed } from '#core/domains.ts'
import { resolveHost } from '#core/stores.ts'
export async function GET(req: Request) { return new Response(null, { status: (await tlsAllowed(new URL(req.url).searchParams.get('domain') ?? '', resolveHost)) ? 200 : 404 }) }
