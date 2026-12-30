/** Shrinks a phone photo before sending it: 8 MB becomes about 400 KB, which matters on mobile data. */
export async function shrink(f: File, max = 2000): Promise<Blob> {
  if (f.size < 700_000 || !/jpe?g|png|webp/.test(f.type)) return f
  try { const b = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, max / Math.max(b.width, b.height)), c = new OffscreenCanvas(Math.round(b.width * k), Math.round(b.height * k)); const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height); return await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 }) } catch { return f }
}
