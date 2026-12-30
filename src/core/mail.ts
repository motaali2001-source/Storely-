import nodemailer, { type Transporter } from 'nodemailer'
import { mustNotHold } from './db.ts'
import { env } from './env.ts'

let t: Transporter | undefined
export const mailReady = () => !!env.smtp.host
/** Emails have somewhere to go: a mail server, or the log while someone tries things out. */
export const mailOn = () => mailReady() || !!process.env.MAIL_TO_LOG
/** Names that are set aside for examples, such as the people in the demo stores. Mail to them can only bounce, and bounces hurt a sender's good name. */
export const madeUp = (to: string) => /@(?:[^@]+\.)?(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i.test(to.trim())
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export async function sendMail(o: { to: string; subject: string; text: string; button?: { label: string; href: string }; from?: string; replyTo?: string | null; image?: string; leave?: { href: string; one?: string; text: string } }) {
  mustNotHold('Sending email')
  if (madeUp(o.to) && (mailReady() || (env.prod && !process.env.MAIL_TO_LOG))) return
  if (!mailReady()) {
    if (env.prod && !process.env.MAIL_TO_LOG) throw new Error('Email is not set up. Add SMTP_HOST to the settings.')
    console.log(`\n[email to ${o.to}] ${o.subject}\n${o.text}${o.button ? `\n${o.button.href}` : ''}\n`)
    return
  }
  t ??= nodemailer.createTransport({ pool: true, maxConnections: 3, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 25_000, host: env.smtp.host, port: env.smtp.port, secure: env.smtp.port === 465, auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined })
  const html = `<div style="font:16px/1.55 system-ui,sans-serif;color:#26182c;max-width:520px;margin:0 auto;padding:24px">${o.image ? `<img src="${esc(o.image)}" alt="" width="520" style="display:block;width:100%;height:auto;border-radius:8px;margin:0 0 20px">` : ''}${o.text.split('\n\n').map((p) => `<p style="margin:0 0 16px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}${o.button ? `<p><a href="${esc(o.button.href)}" style="display:inline-block;background:#571a5c;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${esc(o.button.label)}</a></p>` : ''}${o.leave ? `<p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #e5dde8;font-size:13px;color:#6b5871">${esc(o.leave.text)} <a href="${esc(o.leave.href)}" style="color:#6b5871">Stop these emails</a></p>` : ''}</div>`
  await t.sendMail({ from: o.from ? `"${o.from.replace(/["\r\n]/g, '')}" <${env.smtp.from}>` : env.smtp.from, to: o.to, subject: o.subject, text: `${o.text}${o.button ? `\n\n${o.button.label}: ${o.button.href}` : ''}${o.leave ? `\n\n${o.leave.text} Stop these emails: ${o.leave.href}` : ''}`, html, replyTo: o.replyTo || undefined,
    // Gmail and Yahoo show their own "Unsubscribe" button for these two lines, and ask every bulk sender to have them.
    headers: o.leave?.one ? { 'List-Unsubscribe': `<${o.leave.one}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined })
}
