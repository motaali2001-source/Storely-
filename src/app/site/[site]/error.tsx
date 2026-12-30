'use client'
export default function StoreError({ reset }: { reset: () => void }) { return <div className="empty"><h1>That did not load</h1><p>Your bag is safe. Try once more in a moment.</p><button type="button" className="btn" onClick={reset}>Try again</button></div> }
