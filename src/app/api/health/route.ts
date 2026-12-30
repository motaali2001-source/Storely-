import { connection } from 'next/server'
import { db } from '#core/db.ts'
export async function GET() { await connection(); try { await db`select 1`; return Response.json({ ok: true }) } catch { return Response.json({ ok: false }, { status: 503 }) } }
