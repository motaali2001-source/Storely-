'use client'
// Reads barcodes with the camera. Chrome on Android has a reader built in; iPhones and the rest load our own copy of ZXing at the first scan.
import { useEffect, useRef, useState } from 'react'
import { Icon } from './icon.tsx'

type Read = (v: HTMLVideoElement) => Promise<string | null>
let reader: Promise<Read> | undefined, audio: AudioContext | undefined
async function build(): Promise<Read> {
  const B = (window as any).BarcodeDetector, can: string[] = B ? await B.getSupportedFormats().catch(() => []) : []
  if (can.includes('ean_13') && can.includes('code_128')) { const d = new B({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'].filter((f) => can.includes(f)) }); return async (v) => (await d.detect(v))[0]?.rawValue ?? null }
  const { prepareZXingModule, readBarcodes, ZXING_WASM_VERSION: V } = await import('zxing-wasm/reader')
  await prepareZXingModule({ overrides: { locateFile: (p: string, dir: string) => (p.endsWith('.wasm') ? `/scan/${p}?v=${V}` : dir + p) }, fireImmediately: true })
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true })!
  return async (v) => {
    // Only the band around the line is read: faster, and it takes the code people aim at.
    const w = Math.min(1000, v.videoWidth), k = w / v.videoWidth, h = Math.round(v.videoHeight * k * 0.5)
    if (!w || !h) return null
    c.width = w; c.height = h; g.drawImage(v, 0, v.videoHeight * 0.25, v.videoWidth, v.videoHeight * 0.5, 0, 0, w, h)
    return (await readBarcodes(g.getImageData(0, 0, w, h), { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'ITF', 'QRCode'], tryHarder: true, maxNumberOfSymbols: 1 }))[0]?.text || null
  }
}
function sound(good: boolean) {
  navigator.vibrate?.(good ? 60 : [60, 70, 60]); const c = audio
  if (!c) return
  const o = c.createOscillator(), g = c.createGain(), t = c.currentTime; o.frequency.value = good ? 1480 : 220; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + (good ? 0.12 : 0.3)); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.35)
}
const WHY: Record<string, string> = { NotAllowedError: 'The camera is blocked for this page. Allow it in your browser’s settings, or type the number.', NotFoundError: 'This device has no camera. Type the number, or use a scanner.', NotReadableError: 'Another app is using the camera. Close it and try again.' }
/** `onCode` answers with what it found, or null when nothing has that code. With `many` the camera stays on for the next piece. */
export function Scan({ onCode, many, label = 'Scan', className = 'b' }: { onCode: (code: string) => Promise<string | null> | string | null; many?: boolean; label?: string; className?: string }) {
  const box = useRef<HTMLDialogElement>(null), video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), act = useRef(onCode), [msg, say] = useState<{ t: string; bad?: boolean }>({ t: '' }), [torch, setTorch] = useState<boolean | null>(null)
  act.current = onCode
  const stop = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setTorch(null) }
  useEffect(() => stop, [])
  const loop = async (read: Read, mine: MediaStream) => {
    let last = '', seen = 0
    while (stream.current === mine && video.current) {
      const code = (await read(video.current).catch(() => null))?.trim(), now = Date.now()
      if (code) {
        // The same code counts again only after it has left the picture, so a slow hand never sells two.
        const again = code === last && now - seen < 900; last = code; seen = now
        if (!again) { const r = await act.current(code); sound(r !== null); if (!many && r !== null) { box.current?.close(); return } say({ t: r ?? `Nothing here has the code ${code}`, bad: r === null }) }
      }
      await new Promise((f) => setTimeout(f, 80))
    }
  }
  const start = async () => {
    audio ??= new AudioContext(); void audio.resume(); say({ t: 'Starting the camera' }); box.current!.showModal()
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotFoundError')
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
      if (!box.current?.open) { s.getTracks().forEach((t) => t.stop()); return }
      stream.current = s; video.current!.srcObject = s; await video.current!.play(); if ((s.getVideoTracks()[0]?.getCapabilities?.() as any)?.torch) setTorch(false)
      const read = await (reader ??= build().catch((e) => { reader = undefined; throw e })); say({ t: 'Hold the code on the line' }); void loop(read, s)
    } catch (e: any) { stop(); say({ t: WHY[e?.name] ?? 'The scanner could not start. Type the number instead.', bad: true }) }
  }
  const light = async () => { const on = !torch; await stream.current?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on } as any] }).catch(() => {}); setTorch(on) }
  return <><button type="button" className={className} onClick={() => void start()} aria-label={label || 'Scan a barcode'}><Icon n="scan" size={20} />{label}</button>
    <dialog ref={box} className="scanner" aria-label="Scan a barcode" onClose={stop}><video ref={video} muted playsInline /><span className="aim" aria-hidden /><p role="status" data-bad={msg.bad || undefined}>{msg.t}</p><div className="rowx">{torch != null && <button type="button" className="b" aria-pressed={torch} onClick={() => void light()}><Icon n="bolt" size={18} />{torch ? 'Light off' : 'Light on'}</button>}<button type="button" className="b mari" onClick={() => box.current?.close()}>{many ? 'Done' : 'Close'}</button></div></dialog></>
}
/** A scanner that acts like a keyboard: a burst of keys and Enter. Works also when no field is selected. */
export function useScanner(onCode: (code: string) => void) {
  const act = useRef(onCode); act.current = onCode
  useEffect(() => {
    let s = '', at = 0
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, now = performance.now()
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable || document.querySelector('dialog[open]')) return
      if (now - at > 60) s = ''
      at = now
      if (e.key === 'Enter') { if (s.length >= 4) { e.preventDefault(); act.current(s) } s = '' } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) s += e.key
    }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [])
}
