// node scripts/landing-art.ts : draws the product pictures in the shop window of the platform's own home page.
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import { ART } from './art.ts'
const C = (bg: string, cloth: string, dark: string, trim: string, accent: string) => ({ bg, cloth, dark, trim, accent }), G = '#e9b744'
const out: Record<string, string> = {
  lehenga: ART.lehenga(C('#fbeef3', '#b0134f', '#e0668f', '#f0c04f', '#5a1038'), 'jaal'), sherwani: ART.sherwani(C('#fbeef3', '#f4e8d2', '#ddc79b', '#b98a2c', '#8d1238'), 'jaal', true),
  saree: ART.saree(C('#fbeef3', '#17604a', '#3d8f73', G, '#8d1238'), 'buti'), kurta: ART.kurta(C('#fbeef3', '#1f3f7a', '#4767a6', '#e7c676', '#ffffff'), 'block'),
  'watch-1': ART.watch(C('#27202c', '#8a5a34', '#5c3a1e', '#dcae4b', '#173450') as any, true, false), 'watch-2': ART.watch(C('#27202c', '#b9bec7', '#8b92a0', '#d7dbe2', '#a8431f') as any, false, true),
  'watch-3': ART.watch(C('#27202c', '#59613a', '#3a4025', '#c8ccc4', '#2c321e') as any, false, false), 'watch-4': ART.watch(C('#27202c', '#26232a', '#0f0e12', '#c9ccd3', '#0f5a45') as any, true, false),
  vase: ART.pot(C('#e8f3f1', '#b4532f', '#8f3d20', '#e7a33c', '#d24a6a'), 'vase', 'ikat'), mug: ART.pot(C('#e8f3f1', '#f1e6d2', '#c9a878', '#d98a2b', '#b4532f'), 'mug', 'check'),
  cushion: ART.cushion(C('#e8f3f1', '#b14a2a', '#edc9a4', '#f3dfb9', '#14514c'), 'ikat'), planter: ART.pot(C('#e8f3f1', '#0f5f59', '#0a4541', '#f0c36a', '#e06b3c'), 'planter', 'block'),
}
mkdirSync('public/landing', { recursive: true })
for (const [name, svg] of Object.entries(out)) { const { size } = await sharp(Buffer.from(svg)).resize({ width: 440 }).webp({ quality: 80, effort: 6 }).toFile(`public/landing/${name}.webp`); console.log(name, `${Math.round(size / 1024)} KB`) }
