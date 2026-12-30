import { db } from '#core/db.ts'
import { env } from '#core/env.ts'
import { aiReady } from '#core/claude.ts'
import { billingReady } from '#core/billing.ts'
import { count } from '#core/format.ts'
import { mailReady } from '#core/mail.ts'
import { platform } from '#core/platform.ts'
import type { Plan } from '#core/types.ts'
import { putPlatform, putReplies } from '#admin/actions/platform.ts'
import { ActionForm, Fields, Submit } from '#ui/client.tsx'
import { Badge, Head, Panel } from '#ui/kit.tsx'
import { legalOn } from '#web/legal.tsx'
import { ops } from '#web/session.ts'
export const metadata = { title: 'Settings' }
export default async function OpsSettings() {
  await ops()
  const [P, plans, [ai]] = await Promise.all([platform(), db<Plan[]>`select id, name from plans where active order by position`, db`select coalesce(sum(answers), 0)::int as n from ai_usage where month = date_trunc('month', now() at time zone 'Asia/Kolkata')::date`])
  const checks: [string, boolean, string][] = [['Plans can be paid online', billingReady(), 'PLATFORM_RAZORPAY_KEY_ID and PLATFORM_RAZORPAY_KEY_SECRET'], ['Emails go out', mailReady(), 'SMTP_HOST, SMTP_USER and SMTP_PASS'], ['Assistant and writing help', aiReady(), 'ANTHROPIC_API_KEY'], ['Photos on shared storage', !!env.media.s3.bucket, 'S3_ENDPOINT, S3_BUCKET and keys. Without them photos live on this server’s disk'], ['Terms and privacy pages', legalOn, 'COMPANY_NAME and COMPANY_ADDRESS'], ['GST on your own invoices', !!env.company.gstin, 'COMPANY_GSTIN']]
  return <div className="main slim"><Head title="Settings" /><div className="stack"><Panel title="New stores"><ActionForm action={putPlatform} className="stack"><Fields specs={[{ k: 'signup', label: 'Anyone can open a store', type: 'switch', full: true, hint: 'Turn off to open stores by invitation only' }, { k: 'trialDays', label: 'Free trial', type: 'number', post: 'days', req: true }, { k: 'trialPlan', label: 'What they can try', type: 'select', options: [['', 'The biggest plan'], ...plans.map((p) => [p.id, p.name] as const)] }, { k: 'closed', label: 'What visitors read when it is off', type: 'textarea', full: true, rows: 2 }]} values={P} /><div><Submit>Save</Submit></div></ActionForm></Panel>
    <Panel title="Saved answers for support"><ActionForm action={putReplies} className="stack"><label className="fld"><span className="sr">Saved answers</span><textarea name="replies" rows={10} defaultValue={P.replies.map((r) => `${r.t}\n${r.b}`).join('\n---\n')} placeholder={'Connect a domain\nHi {name}, open Online store, then Web address …\n---\nRefund a plan\nHi {name}, …'} /><small>The first line is the name, the rest is the answer. Put --- between two answers. {'{name}'} becomes their first name.</small></label><div><Submit>Save answers</Submit></div></ActionForm></Panel>
    <Panel title="What is switched on"><ul>{checks.map(([l, on, how]) => <li key={l} className="line" style={{ gridTemplateColumns: '1fr auto' }}><span><b className="strong">{l}</b>{!on && <span className="mute small"><br />Set {how}</span>}</span><Badge tone={on ? 'good' : 'warn'}>{on ? 'On' : 'Not yet'}</Badge></li>)}</ul>{aiReady() && <p className="mute" style={{ paddingTop: '.75rem' }}>The assistant has given {count(ai!.n)} answers to all stores together this month.</p>}</Panel></div></div>
}
