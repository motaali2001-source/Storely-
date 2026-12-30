import type { ReactNode } from 'react'
import { safeHref } from '#core/themes.ts'
/** Turns plain text into paragraphs, "## " headings, "- " lists, **bold** and [links](/c/all). No HTML gets through. */
export function Prose({ text, base = '' }: { text: string; base?: string }) {
  return <>{text.replace(/\r/g, '').split(/\n{2,}/).filter((b) => b.trim()).flatMap((b, i) => {
    if (b.startsWith('## ')) { const [h, ...rest] = b.slice(3).split('\n'); return [<h2 key={i}>{h}</h2>, ...(rest.length ? [<Block key={`${i}r`} lines={rest} base={base} />] : [])] }
    return [<Block key={i} lines={b.split('\n')} base={base} />]
  })}</>
}
const ITEM = /^\s*[-•*]\s+/
function Block({ lines, base }: { lines: string[]; base: string }) {
  const out: ReactNode[] = []
  for (let i = 0; i < lines.length; ) {
    const list = ITEM.test(lines[i]!), from = i
    while (i < lines.length && ITEM.test(lines[i]!) === list) i++
    const part = lines.slice(from, i)
    out.push(list ? <ul key={from}>{part.map((l, n) => <li key={n}>{inline(l.replace(ITEM, ''), base)}</li>)}</ul> : <p key={from}>{part.flatMap((l, n) => (n ? [<br key={n} />, ...inline(l, base)] : inline(l, base)))}</p>)
  }
  return <>{out}</>
}
function inline(t: string, base: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/).filter(Boolean).map((x, i) => {
    if (x.startsWith('**')) return <strong key={i}>{x.slice(2, -2)}</strong>
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(x), h = m && safeHref(m[2])
    return m ? (h ? <a key={i} href={h.startsWith('/') ? base + h : h}>{m[1]}</a> : m[1]) : x
  })
}
