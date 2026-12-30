import { notFound } from 'next/navigation'
import { themeVars } from '#core/themes.ts'
import { Bridge } from '#admin/preview-bridge.tsx'
import { Sections } from '#store/sections.tsx'
import { Footer, Header } from '#store/server.tsx'
import { getStore } from '#web/data.ts'
import { need } from '#web/session.ts'

/** The storefront's real components, fed with the unpublished draft. What you see here is what shoppers get. */
export default async function Preview({ params }: { params: Promise<{ store: string }> }) {
  const slug = (await params).store, s = await need(slug, 'storefront'), pub = await getStore(slug)
  if (!pub) notFound()
  const theme = s.store.theme_draft ?? s.store.theme, store = { ...pub, theme, logo: s.store.logo, name: s.store.name }, vars = themeVars(theme)
  return <><style>{`html{${Object.entries(vars).map(([k, v]) => `${k === 'colorScheme' ? 'color-scheme' : k}:${v}`).join(';')}}[data-section]{position:relative;cursor:pointer}[data-section][data-on]::after,[data-section]:hover::after{content:'';position:absolute;inset:0;outline:3px solid #f7ae1d;outline-offset:-3px;pointer-events:none;z-index:40}html{scrollbar-gutter:auto!important;scrollbar-width:none}.tabs{display:none!important}body{padding-bottom:0!important}`}</style><script dangerouslySetInnerHTML={{ __html: `document.documentElement.dataset.font=${JSON.stringify(theme.font)}` }} />
    <Bridge font={theme.font} /><div data-section="_top"><Header store={store} base="" /></div><main id="main"><Sections store={store} base="" sections={theme.sections} preview /></main><div data-section="_foot"><Footer store={store} base="" /></div></>
}
