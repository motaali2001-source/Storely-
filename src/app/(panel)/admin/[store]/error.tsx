'use client'
import { Icon } from '#ui/icon.tsx'
/** One broken page never takes the menu down with it. */
export default function PageError({ reset, error }: { error: Error & { digest?: string }; reset: () => void }) {
  return <div className="main"><section className="panel"><div className="none"><Icon n="alert" size={34} /><h2>This page did not load</h2><p>Nothing you saved is lost. Try once more, and if it happens again send us this code: {error.digest ?? 'none'}.</p><button type="button" className="b pri" onClick={reset}>Try again</button></div></section></div>
}
