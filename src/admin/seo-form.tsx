'use client'
import { useState } from 'react'
import type { StoreSeo } from '#core/types.ts'
import { ActionForm, Field, Submit, type Act } from '#ui/client.tsx'
import { Counter, Serp } from './bits.tsx'
export function SeoForm({ action, url, name, seo, about }: { action: Act; url: string; name: string; seo: StoreSeo; about: string }) {
  const [t, setT] = useState(seo.title ?? ''), [d, setD] = useState(seo.description ?? ''), title = t || name, text = d || about
  return <ActionForm action={action} className="stack"><Serp url={url} title={title} text={text} /><label className="fld"><span>Title</span><input name="title" value={t} onChange={(e) => setT(e.target.value)} placeholder={name} /><Counter n={title.length} max={60} /></label><label className="fld"><span>Description</span><textarea name="description" rows={2} value={d} onChange={(e) => setD(e.target.value)} placeholder={about} /><Counter n={text.length} max={155} /></label>
    <div className="cols"><Field s={{ k: 'google', label: 'Google verification', placeholder: 'Paste the meta tag', hint: 'Search Console, then “HTML tag”' }} value={seo.google} /><Field s={{ k: 'bing', label: 'Bing verification', placeholder: 'Paste the meta tag', hint: 'Bing Webmaster Tools' }} value={seo.bing} /><Field s={{ k: 'ga4', label: 'Google Analytics', placeholder: 'G-ABC123XYZ', hint: 'Optional. Your own Analytics page needs nothing.' }} value={seo.ga4} /><Field s={{ k: 'metaPixel', label: 'Meta pixel', placeholder: '1234567890', hint: 'Optional, for Instagram and Facebook ads' }} value={seo.metaPixel} /></div>
    <Field s={{ k: 'hidden', label: 'Hide the store from search engines', type: 'switch', hint: 'Use while you are still setting up' }} value={seo.hidden} /><div><Submit>Save</Submit></div></ActionForm>
}
