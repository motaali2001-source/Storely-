'use client'
import { BUSINESS } from '#core/themes.ts'
import { openStore } from '#web/auth-actions.ts'
import { ActionForm, Fields, Submit } from '#ui/client.tsx'
export const NewStore = () => <ActionForm action={openStore} className="stack"><Fields specs={[{ k: 'store', label: 'Store name', req: true }, { k: 'business', label: 'What do you sell?', type: 'select', options: Object.entries(BUSINESS).map(([k, v]) => [k, v.label] as const) }]} /><div><Submit>Open the store</Submit></div></ActionForm>
