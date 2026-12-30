// Photos are resized once, at upload, into the exact sizes the pages ask for. Nothing is processed while a shopper waits.
import { createHash, createHmac } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, normalize } from 'node:path'
import sharp from 'sharp'
import { mustNotHold, UserError } from './db.ts'
import { env } from './env.ts'
import { WIDTHS } from './sizes.ts'
import type { Img } from './types.ts'

export { WIDTHS }
const s3 = env.media.s3
const useS3 = !!(s3.endpoint && s3.bucket && s3.key), blobs = useS3 ? '' : env.media.blobs
/** Netlify's file store. Strong: a photo is there for everyone the moment the upload is done. */
const photos = async () => (await import('@netlify/blobs')).getStore({ name: 'photos', consistency: 'strong' })

async function put(key: string, body: Buffer, type: string) {
  if (blobs === 'netlify') { await (await photos()).set(key, new Uint8Array(body).buffer as ArrayBuffer); return }
  if (blobs === 'vercel') { await (await import('@vercel/blob')).put(`photos/${key}`, body, { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: type, cacheControlMaxAge: 31536000 }); return }
  if (!useS3) {
    const file = join(env.media.dir, key)
    await mkdir(dirname(file), { recursive: true })
    return writeFile(file, body)
  }
  // AWS Signature v4 for a single PUT: works with Cloudflare R2, AWS S3, MinIO and Backblaze.
  const url = new URL(`${s3.endpoint}/${s3.bucket}/${key}`), now = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''), day = now.slice(0, 8)
  const hash = createHash('sha256').update(body).digest('hex'), h: Record<string, string> = { 'cache-control': 'public, max-age=31536000, immutable', 'content-type': type, host: url.host, 'x-amz-content-sha256': hash, 'x-amz-date': now }
  const names = Object.keys(h).sort(), canon = ['PUT', url.pathname, '', ...names.map((n) => `${n}:${h[n]}`), '', names.join(';'), hash].join('\n'), scope = `${day}/${s3.region}/s3/aws4_request`
  const mac = (k: string | Buffer, v: string) => createHmac('sha256', k).update(v).digest()
  const sig = createHmac('sha256', mac(mac(mac(mac(`AWS4${s3.secret}`, day), s3.region), 's3'), 'aws4_request')).update(['AWS4-HMAC-SHA256', now, scope, createHash('sha256').update(canon).digest('hex')].join('\n')).digest('hex')
  const { host: _, ...send } = h
  const r = await fetch(url, { method: 'PUT', headers: { ...send, Authorization: `AWS4-HMAC-SHA256 Credential=${s3.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` }, body: new Uint8Array(body) })
  if (!r.ok) throw new Error(`Could not store the photo (${r.status}).`)
}

/** Re-encodes the file, which also strips camera location data and anything hidden inside it. `name` is what the address is made from, normally the file itself. */
export async function saveImage(storeId: number, input: Buffer, alt = '', name: string | Buffer = input): Promise<Img> {
  const base = sharp(input, { limitInputPixels: 60e6, failOn: 'error' }).rotate()
  const meta = await base.metadata().catch(() => null)
  if (!meta?.width || !meta.height || !['jpeg', 'png', 'webp', 'avif', 'heif', 'gif', 'svg', 'tiff'].includes(meta.format ?? '')) throw new UserError('That file is not a photo we can read. Use JPG, PNG or WebP.')
  const flip = (meta.orientation ?? 1) >= 5, w0 = flip ? meta.height : meta.width, h0 = flip ? meta.width : meta.height
  const w = Math.min(w0, WIDTHS.at(-1)!), h = Math.round((h0 * w) / w0)
  const key = `${storeId}/${createHash('sha256').update(name).digest('base64url').slice(0, 20)}`
  const flat = await base.flatten({ background: '#ffffff' }).toColourspace('srgb').resize({ width: w }).png({ compressionLevel: 1 }).toBuffer()
  const [r, g, b] = await sharp(flat).resize(1, 1).raw().toBuffer()
  await Promise.all([
    ...WIDTHS.map(async (x) => put(`${key}/${x}.webp`, await sharp(flat).resize({ width: Math.min(x, w), withoutEnlargement: true }).webp({ quality: x <= 480 ? 74 : 78, effort: 4 }).toBuffer(), 'image/webp')),
    put(`${key}/share.jpg`, await sharp(flat).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer(), 'image/jpeg'),
  ])
  return { src: useS3 ? `${s3.publicUrl || `${s3.endpoint}/${s3.bucket}`}/${key}` : `/media/${key}`, w, h, alt, tone: `#${[r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('')}` }
}
export async function readMedia(path: string) {
  const clean = normalize(path).replace(/^([/\\.])+/, '')
  if (!/^\d+\/[\w-]{20}\/(\d+\.webp|share\.jpg)$/.test(clean)) return null
  if (blobs === 'netlify') { const b = await (await photos()).get(clean, { type: 'arrayBuffer' }); return b && Buffer.from(b) }
  if (blobs === 'vercel') { const b = await (await import('@vercel/blob')).get(`photos/${clean}`, { access: 'public' }); return b?.stream ? Buffer.from(await new Response(b.stream).arrayBuffer()) : null }
  return readFile(join(env.media.dir, clean)).catch(() => null)
}

const privateIp = (ip: string) => /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\b/.test(ip) || /^(::1?$|f[cd]|fe[89ab]|::ffff:)/i.test(ip)
/** Downloads a photo from an import file. Only public https addresses, so a CSV cannot make our server read internal pages. */
export async function fetchImage(url: string): Promise<Buffer> {
  mustNotHold('Downloading a photo')
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.port || u.username) throw new Error('Only https photo links can be imported.')
  const { lookup } = await import('node:dns/promises')
  const ips = await lookup(u.hostname, { all: true })
  if (!ips.length || ips.some((i) => privateIp(i.address))) throw new Error('That address is not allowed.')
  const r = await fetch(u, { signal: AbortSignal.timeout(20_000), redirect: 'error' })
  if (!r.ok) throw new Error(`The photo link answered ${r.status}.`)
  if (Number(r.headers.get('content-length') ?? 0) > 15e6) throw new Error('The photo is larger than 15 MB.')
  const b = Buffer.from(await r.arrayBuffer())
  if (b.length > 15e6) throw new Error('The photo is larger than 15 MB.')
  return b
}
