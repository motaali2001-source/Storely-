// Email, CSV and background jobs.
const config = require('../config');
const { all, run } = require('../db');
const { nowSql } = require('../lib/helpers');

// ---------- Email (password resets). Without SMTP settings, emails are printed to the log. ----------
let transporter;
async function sendMail({ to, subject, text }) {
  if (!config.smtp.host) {
    console.log(`[mail] SMTP not configured. Would send to ${to}: ${subject}\n${text}`);
    return { logged: true };
  }
  if (!transporter) {
    transporter = require('nodemailer').createTransport({
      host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
    });
  }
  return transporter.sendMail({ from: `${config.platformName} <${config.smtp.from}>`, to, subject, text });
}

// ---------- CSV ----------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}
function toCsv(rows) {
  const cell = (v) => {
    let x = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t]/.test(x) && !/^-?\d+(\.\d+)?$/.test(x)) x = `'${x}`; // block spreadsheet formulas
    return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
  };
  return `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`;
}

// ---------- Background jobs (single server; use one instance or set JOBS_ENABLED=false on extras) ----------
function every(ms, name, fn) {
  const tick = async () => {
    try { await fn(); } catch (e) { console.error(`[job:${name}]`, e.message); }
  };
  setTimeout(tick, 20000).unref();
  setInterval(tick, ms).unref();
}

function startJobs() {
  if (!config.jobsEnabled) return;
  const { getStore } = require('./stores');
  every(10 * 60000, 'domains', async () => {
    const { checkDomain } = require('./domains');
    for (const d of all("SELECT * FROM domains WHERE status != 'active' AND created_at > datetime('now', '-14 days')")) await checkDomain(d);
  });
  every(30 * 60000, 'tracking', async () => {
    const shipping = require('./shipping');
    const due = all(`SELECT * FROM shipments WHERE provider = 'shiprocket' AND awb IS NOT NULL
      AND status NOT IN ('delivered', 'rto', 'cancelled') AND (last_synced_at IS NULL OR last_synced_at < datetime('now', '-25 minutes')) LIMIT 100`);
    for (const s of due) {
      try { await shipping.syncTracking(getStore(s.store_id), s); } catch (e) { console.error('[job:tracking]', s.awb, e.message); }
    }
  });
  every(15 * 60000, 'payment-reminders', async () => {
    const wa = require('./whatsapp');
    const due = all(`SELECT * FROM orders WHERE status = 'pending_payment' AND reminder_sent_at IS NULL AND whatsapp_opt_in = 1
      AND created_at < datetime('now', '-30 minutes') AND created_at > datetime('now', '-24 hours') LIMIT 100`);
    for (const o of due) {
      run('UPDATE orders SET reminder_sent_at = ? WHERE id = ?', nowSql(), o.id);
      await wa.notify(getStore(o.store_id), 'payment_reminder', o);
    }
  });
  every(24 * 3600000, 'cleanup', async () => {
    run("DELETE FROM carts WHERE updated_at < datetime('now', '-30 days')");
    run("DELETE FROM password_resets WHERE expires_at < datetime('now')");
  });
}

module.exports = { sendMail, parseCsv, toCsv, startJobs };
