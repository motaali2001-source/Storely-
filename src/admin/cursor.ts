/** Remembers the last row shown as "exact time + id". Rows saved in the same instant are never skipped or repeated. */
export const cursor = (r: { cur: string; id: number }) => `${r.cur.replace(' ', 'T')}_${r.id}`
export function fromCursor(s?: string) {
  const m = /^(\d{4}-\d\d-\d\dT[\d:.]+[+-]\d\d(?::\d\d)?)_(\d+)$/.exec(s ?? '')
  return m ? { at: m[1]!, id: Number(m[2]) } : null
}
/** Same address with some query values changed. Empty values disappear. */
export function qs(base: string, sp: Record<string, string | undefined>, change: Record<string, string | undefined> = {}) {
  const u = new URLSearchParams(Object.entries({ ...sp, ...change }).filter(([, v]) => v) as [string, string][])
  return u.size ? `${base}?${u}` : base
}
