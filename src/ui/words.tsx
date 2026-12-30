// Turns the assistant's text into headings, lists, tables and links. Only these; no HTML from outside ever gets through.
import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'

const ITEM = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/, ROW = /^\s*\|.*\|\s*$/, RULE = /^\s*\|?[\s:|-]+\|?\s*$/
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
export function Words({ text, base }: { text: string; base: string }) {
  const L = text.replace(/\r/g, '').split('\n'), out: ReactNode[] = []
  for (let i = 0; i < L.length; ) {
    const l = L[i]!, k = i
    if (!l.trim()) { i++; continue }
    if (/^#{1,4}\s/.test(l)) { out.push(<h3 key={k}>{inline(l.replace(/^#+\s*/, ''), base)}</h3>); i++; continue }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) { i++; continue }
    if (ROW.test(l) && L[i + 1] && RULE.test(L[i + 1]!)) {
      const head = cells(l), rows: string[][] = []; i += 2
      while (i < L.length && ROW.test(L[i]!)) rows.push(cells(L[i++]!))
      const num = head.map((_, c) => rows.length > 0 && rows.every((r) => /^[\s₹+\-–−\d.,%()LKCr]*$/.test((r[c] ?? '').replace(/\*\*/g, ''))))
      out.push(<div className="tw" key={k}><table className="tbl"><thead><tr>{head.map((h, c) => <th key={c} className={num[c] ? 'num' : undefined}>{inline(h, base)}</th>)}</tr></thead><tbody>{rows.map((r, n) => <tr key={n}>{head.map((_, c) => <td key={c} className={num[c] ? 'num' : undefined}>{inline(r[c] ?? '', base)}</td>)}</tr>)}</tbody></table></div>); continue
    }
    if (ITEM.test(l)) {
      const items: string[] = [], one = /^\s*\d/.test(l)
      while (i < L.length && (ITEM.test(L[i]!) || (/^\s{2,}\S/.test(L[i]!) && items.length))) { if (ITEM.test(L[i]!)) items.push(L[i]!.replace(ITEM, '')); else items[items.length - 1] += `\n${L[i]!.trim()}`; i++; if (!L[i]?.trim() && L[i + 1] && ITEM.test(L[i + 1]!)) i++ }
      const li = items.map((x, n) => <li key={n}>{lines(x, base)}</li>); out.push(one ? <ol key={k}>{li}</ol> : <ul key={k}>{li}</ul>); continue
    }
    const para: string[] = []; while (i < L.length && L[i]!.trim() && !ITEM.test(L[i]!) && !/^#{1,4}\s/.test(L[i]!) && !(ROW.test(L[i]!) && L[i + 1] && RULE.test(L[i + 1]!))) para.push(L[i++]!)
    if (para.length) out.push(<p key={k}>{lines(para.join('\n'), base)}</p>); else i++
  }
  return <>{out}</>
}
const lines = (t: string, base: string) => t.split('\n').map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l, base)}</Fragment>)
function inline(t: string, base: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/).filter(Boolean).map((x, i) => {
    if (x.startsWith('**') && x.length > 4) return <b key={i}>{inline(x.slice(2, -2), base)}</b>
    if (x.startsWith('`') && x.length > 2) return <code key={i}>{x.slice(1, -1)}</code>
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(x)
    if (!m) return x
    if (/^\/(?!\/)[\w\-./?=&%#:]*$/.test(m[2]!)) return <Link key={i} className="link" href={base + (m[2] === '/' ? '' : m[2])}>{m[1]}</Link>
    return /^https:\/\/[^\s"'<>]+$/.test(m[2]!) ? <a key={i} className="link" href={m[2]} target="_blank" rel="noopener noreferrer">{m[1]}</a> : m[1]
  })
}
