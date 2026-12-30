'use client'
import Link from 'next/link'
import { useState, type ComponentProps } from 'react'

/** Loads the next page the moment a finger or pointer touches the link, so it is usually ready before the tap ends.
 *  Nothing is fetched for links people only scroll past. */
export function A({ href, onPointerEnter, onTouchStart, ...p }: Omit<ComponentProps<typeof Link>, 'href' | 'prefetch'> & { href: string }) {
  const [hot, set] = useState(false)
  if (/^(https?:|tel:|mailto:|upi:)/.test(href)) return <a href={href} {...(p as any)} rel="noopener" target={href.startsWith('http') ? '_blank' : undefined} />
  return <Link href={href} prefetch={hot} onPointerEnter={(e) => { set(true); onPointerEnter?.(e) }} onTouchStart={(e) => { set(true); onTouchStart?.(e) }} {...p} />
}
