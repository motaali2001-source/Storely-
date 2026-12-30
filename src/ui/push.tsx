'use client'
import { useEffect, useState } from 'react'
import { toast } from './client.tsx'
import { Icon } from './icon.tsx'

type Say = { ok?: string; error?: string }
/** Asks the browser for permission only after a tap, because browsers block pages that ask by themselves. */
export function PushSwitch({ vapid, on: save, off, label = 'Tell me on this device', className = 'b' }: { vapid: string; on: (sub: unknown) => Promise<Say>; off: (endpoint: string) => Promise<Say>; label?: string; className?: string }) {
  const [state, set] = useState<'load' | 'off' | 'on' | 'blocked' | 'none' | 'busy'>('load')
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return set('none')
    if (Notification.permission === 'denied') return set('blocked')
    void navigator.serviceWorker.getRegistration('/').then(async (r) => { const s = await r?.pushManager.getSubscription(); set(s ? 'on' : 'off'); if (s) void save(s.toJSON()) }, () => set('off'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const start = async () => {
    set('busy')
    try {
      if ((await Notification.requestPermission()) !== 'granted') { set('blocked'); return }
      await navigator.serviceWorker.register('/sw.js', { scope: '/' }); const r = await navigator.serviceWorker.ready
      const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapid }), x = await save(s.toJSON())
      toast(x.error ?? x.ok ?? 'Notifications are on', !!x.error); set(x.error ? 'off' : 'on')
    } catch { toast('This browser did not allow it. Try Chrome, Edge or Safari.', true); set('off') }
  }
  const end = async () => { set('busy'); const s = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription(); if (s) { await off(s.endpoint); await s.unsubscribe() } set('off'); toast('Notifications are off on this device') }
  if (state === 'load') return null
  if (state === 'none') return <p className="mute small">{/iPhone|iPad/.test(navigator.userAgent) ? 'For notifications on an iPhone: tap Share, then Add to Home Screen, and open it from there.' : 'This browser cannot show notifications.'}</p>
  if (state === 'blocked') return <p className="mute small">Notifications are blocked for this page. Allow them in your browser's site settings, then reload.</p>
  return state === 'on' ? <button type="button" className={className} onClick={() => void end()}><Icon n="bell" size={18} />Notifications are on</button> : <button type="button" className={className} disabled={state === 'busy'} onClick={() => void start()}>{state === 'busy' ? <span className="spin" /> : <Icon n="bell" size={18} />}{label}</button>
}
