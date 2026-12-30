'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
/** Talks to the theme editor around this frame. Only messages from our own address count. */
export function Bridge({ font }: { font: string }) {
  const r = useRouter()
  useEffect(() => { document.documentElement.dataset.font = font }, [font])
  useEffect(() => {
    const tell = (m: unknown) => parent.postMessage(m, location.origin)
    const click = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); const id = (e.target as HTMLElement).closest<HTMLElement>('[data-section]')?.dataset.section; if (id) tell({ pick: id }) }
    const hear = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== parent) return
      const { vars, font: f, refresh, show } = e.data ?? {}, h = document.documentElement
      if (vars) for (const [k, v] of Object.entries(vars)) k === 'colorScheme' ? (h.style.colorScheme = String(v)) : h.style.setProperty(k, String(v))
      if (f) h.dataset.font = f
      if (refresh) r.refresh()
      if (show !== undefined) { document.querySelectorAll('[data-on]').forEach((x) => x.removeAttribute('data-on')); const el = show && document.querySelector<HTMLElement>(`[data-section="${CSS.escape(show)}"]`); if (el) { el.dataset.on = ''; const b = el.getBoundingClientRect(); if (b.top < 60 || b.top > innerHeight * 0.6) scrollTo({ top: scrollY + b.top - 90, behavior: 'smooth' }) } }
    }
    addEventListener('click', click, true); addEventListener('submit', click as any, true); addEventListener('message', hear); tell({ ready: 1 })
    return () => { removeEventListener('click', click, true); removeEventListener('submit', click as any, true); removeEventListener('message', hear) }
  }, [r])
  return null
}
