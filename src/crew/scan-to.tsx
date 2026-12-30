'use client'
import { useRouter } from 'next/navigation'
import { Scan } from '#ui/scan.tsx'
/** Scans a code and opens the page that shows what it belongs to. */
export function ScanTo({ base }: { base: string }) { const r = useRouter(); return <Scan label="" className="b sq" onCode={(c) => { r.push(base + encodeURIComponent(c)); return c }} /> }
