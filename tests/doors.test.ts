// A layout cannot protect a page: Next.js renders them side by side, and a crafted request can ask for the page alone.
// So every private page and route has to check who is asking, itself, before it reads anything.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'vitest'

const APP = join(import.meta.dirname, '../src/app'), walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
const files = ['(panel)', '(print)', 'admin-preview', 'crew', 'api/crew'].flatMap((d) => walk(join(APP, d))).filter((f) => /(page\.tsx|route\.ts)$/.test(f)).map((f) => [relative(APP, f), readFileSync(f, 'utf8')] as const)
const CHECK = /\b(need|staff|ops|edit|mustSignIn|seller|rider|me)\(/
/** One of these locks, or a helper of the same file that starts with one. */
const lock = (code: string, base: string) => {
  const own = [...code.matchAll(/^const (\w+) = async \([\s\S]*?(?=^(?:const|export|function|async|\/\/|\/\*\*)|(?![\s\S]))/gm)].filter((m) => new RegExp(`\\b(${base})\\(`).test(m[0])).map((m) => m[1])
  return new RegExp(`\\b(${[base, ...own].join('|')})\\(`)
}
test('no layout writes its own <head>: React can lose its place after one while a page is still arriving', () => {
  for (const f of walk(APP).filter((f) => f.endsWith('layout.tsx'))) expect([relative(APP, f), /return[^\n]*<head>/.test(readFileSync(f, 'utf8'))]).toEqual([relative(APP, f), false])
})
describe('every private page and route has its own lock', () => {
  test('there are pages to look at', () => expect(files.length).toBeGreaterThan(40))
  test.each(files.filter(([f]) => !f.endsWith('manifest.webmanifest/route.ts')))('%s', (_f, code) => {
    const body = code.slice(code.search(/export (default )?async function (GET|POST|[A-Z]\w+)\(/)), check = body.search(CHECK), reads = body.search(/\b(db|read|tenant|suggestions|dashboard|plans|usage)(<[^(]*>)?[(`]/)
    expect(check).toBeGreaterThan(-1)
    if (reads > -1) expect(check).toBeLessThan(reads)
  })
  test('actions in the seller and rider apps check who is asking', () => {
    for (const f of ['actions.ts', 'desk.ts']) { const code = readFileSync(join(APP, '../crew', f), 'utf8'), ok = lock(code, 'must|seller|rider'); for (const p of code.split(/(?=export async function )/).slice(1).filter((p) => !p.startsWith('export async function crewIn('))) expect([ok.test(p), p.slice(0, 70)]).toEqual([true, p.slice(0, 70)]) }
  })
  test.each(readdirSync(join(APP, '../admin/actions')))('actions in %s check the role first', (f) => {
    const code = readFileSync(join(APP, '../admin/actions', f), 'utf8'), parts = code.split(/(?=export async function )/).slice(1), ok = lock(code, 'edit|need|staff|ops|me|mustSignIn')
    for (const p of parts) expect([ok.test(p), p.slice(0, 70)]).toEqual([true, p.slice(0, 70)])
  })
})
