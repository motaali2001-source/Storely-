import { db } from '#core/db.ts'
import type { Domain } from '#core/domains.ts'
import { env } from '#core/env.ts'
import { isRoot, label, twin } from '#core/hosts.ts'
import { ago } from '#core/format.ts'
import { storeUrl } from '#core/stores.ts'
import { domainStep, putDomain } from '#admin/actions/settings.ts'
import { CopyBox, Do, FormDialog, Refresh } from '#ui/client.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { need } from '#web/session.ts'
export const metadata = { title: 'Web address' }
export default async function Domains({ params }: { params: Promise<{ store: string }> }) {
  const s = await need((await params).store, 'storefront'), id = s.store.id, slug = s.store.slug, list = (await db`select * from domains where store_id = ${id} order by is_primary desc, created_at`) as unknown as Domain[], main = list.find((d) => d.is_primary), act = domainStep.bind(null, slug), waiting = list.some((d) => d.status === 'pending')
  return <div className="main slim">{waiting && <Refresh every={20_000} />}<Head title="Web address" sub="Where shoppers find you"><FormDialog label="Add your domain" icon="plus" className="b pri" title="Add your domain" action={putDomain.bind(null, slug)} submit="Add" specs={[{ k: 'hostname', label: 'Domain', placeholder: 'www.yourbrand.com', full: true, req: true, hint: 'One you already own. You can buy one from GoDaddy, BigRock, Hostinger or any other seller.' }]} /></Head><div className="stack">
    <Panel><ul><li className="line" style={{ gridTemplateColumns: '1fr auto' }}><div><b className="strong">{storeUrl(s.store).replace(/^https?:\/\//, '')}</b> {!main && <Badge tone="good">Main address</Badge>}<p className="mute">Free, and always works.{main && ' Sends people to your own domain.'}</p></div>{main && <Do action={act} fields={{ do: 'platform' }}>Make main</Do>}</li>
      {list.filter((d) => d.status === 'active').map((d) => <li key={d.hostname} className="line" style={{ gridTemplateColumns: '1fr auto' }}><div><b className="strong">{d.hostname}</b> {d.is_primary ? <Badge tone="good">Main address</Badge> : <Badge>Connected</Badge>}<p className="mute">Secure (https), renewed by itself.</p></div><span className="rowx nowr" style={{ '--gap': '.35rem' } as any}>{!d.is_primary && <Do action={act} fields={{ do: 'primary', hostname: d.hostname }}>Make main</Do>}<Do action={act} fields={{ do: 'remove', hostname: d.hostname }} className="b sm bare" confirm={`Remove ${d.hostname}? People using it will no longer reach your store.`}>Remove</Do></span></li>)}</ul></Panel>
    {list.filter((d) => d.status === 'pending').map((d) => { const root = isRoot(d.hostname), name = label(d.hostname), txt = root ? '_storely' : `_storely.${name}`; return <Panel key={d.hostname} title={<>{d.hostname} <Badge tone="warn">Waiting for DNS</Badge></>} action={<Do action={act} fields={{ do: 'remove', hostname: d.hostname }} className="b sm bare">Remove</Do>}><div className="stack"><p>Sign in where you bought the domain, open its DNS settings and add these two records.</p>
      <ul className="dns">{[['TXT', txt, d.verify_token], [root ? 'A' : 'CNAME', name, root ? env.serverIp || 'Ask support for the address' : env.cnameTarget]].map(([type, n, value]) => <li key={type}><b className="strong">{type}</b><CopyBox label="Name" text={n!} /><CopyBox label="Value" text={value!} /></li>)}</ul>
      {root && !env.serverIp && <p className="note warn">For a domain without “www”, ask support for the server’s address, or add www.{d.hostname} instead.</p>}
      {twin(d.hostname) && (root || env.serverIp) && <p className="mute small">To make {twin(d.hostname)} work too, add one more: {root ? <>CNAME, name <b>www</b>, value <b>{env.cnameTarget}</b></> : <>A, name <b>@</b>, value <b>{env.serverIp}</b></>}. It forwards to {d.hostname}.</p>}
      <div className="rowx apart"><p className="mute small">{d.last_error ? `${d.last_error} ` : ''}{d.checked_at ? `Last checked ${ago(d.checked_at)}. ` : ''}We check every 10 minutes. DNS changes can take a few hours.</p><Do action={act} fields={{ do: 'check', hostname: d.hostname }} className="b">Check now</Do></div></div></Panel> })}</div></div>
}
