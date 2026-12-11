// Custom domains: merchant adds a TXT record (proves ownership) and a CNAME/A record
// (points traffic here). SSL certificates are issued automatically by Caddy on-demand TLS,
// which asks /internal/tls-ask before issuing — see deploy/Caddyfile.
const dns = require('dns').promises;
const config = require('../config');
const { one, insert, update, run } = require('../db');
const { randomToken } = require('../lib/crypto');
const { nowSql } = require('../lib/helpers');

const HOST_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function normalizeHost(input) {
  return String(input || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
}

const isApex = (host) => {
  const parts = host.split('.');
  if (parts.length === 2) return true;
  return parts.length === 3 && ['co', 'org', 'net', 'gen', 'firm', 'ind', 'ac', 'edu', 'gov'].includes(parts[1]) && parts[2].length === 2;
};

// Part of the hostname to type in the DNS "Name/Host" box ('@' for the root domain)
function hostLabel(host) {
  const parts = host.split('.');
  const keep = parts.length >= 3 && ['co', 'org', 'net', 'gen', 'firm', 'ind', 'ac', 'edu', 'gov'].includes(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.length > keep ? parts.slice(0, parts.length - keep).join('.') : '@';
}

function addDomain(store, input) {
  const host = normalizeHost(input);
  if (!HOST_RE.test(host)) throw new Error('Enter a valid domain, like www.yourbrand.com');
  if (host === config.platformDomain || host.endsWith(`.${config.platformDomain}`)) {
    throw new Error(`You already have ${store.slug}.${config.platformDomain} for free. Add a domain you own here.`);
  }
  if (one('SELECT 1 FROM domains WHERE hostname = ?', host)) throw new Error('This domain is already connected to a store.');
  const id = insert('domains', { store_id: store.id, hostname: host, verification_token: `verify-${randomToken(12)}` });
  return one('SELECT * FROM domains WHERE id = ?', id);
}

async function checkDomain(domain) {
  const errors = [];
  let txtOk = false;
  let dnsOk = false;
  if (config.domainVerifyBypass) {
    txtOk = true;
    dnsOk = true;
  } else {
    const txtName = `${config.verifyPrefix}.${domain.hostname}`;
    try {
      const recs = await dns.resolveTxt(txtName);
      txtOk = recs.some((r) => r.join('').trim() === domain.verification_token);
      if (!txtOk) errors.push(`The TXT record on ${txtName} does not match the verification value.`);
    } catch {
      errors.push(`TXT record ${txtName} not found yet.`);
    }
    let cnames = [];
    let ips = [];
    try { cnames = (await dns.resolveCname(domain.hostname)).map((c) => c.toLowerCase().replace(/\.$/, '')); } catch { /* none */ }
    try { ips = await dns.resolve4(domain.hostname); } catch { /* none */ }
    if (cnames.includes(config.cnameTarget) || (config.serverIp && ips.includes(config.serverIp))) dnsOk = true;
    else if (!cnames.length && !ips.length) errors.push(`${domain.hostname} has no DNS record pointing to us yet.`);
    else errors.push(`${domain.hostname} currently points to ${[...cnames, ...ips].join(', ')}.`);
  }
  const status = txtOk && dnsOk ? 'active' : 'pending';
  update('domains', domain.id, { txt_ok: txtOk, dns_ok: dnsOk, status, last_error: errors.join(' ') || null, last_checked_at: nowSql() });
  if (status === 'active' && !one('SELECT 1 FROM domains WHERE store_id = ? AND is_primary = 1', domain.store_id)) {
    run('UPDATE domains SET is_primary = 1 WHERE id = ?', domain.id);
  }
  return one('SELECT * FROM domains WHERE id = ?', domain.id);
}

function setPrimary(storeId, domainId) {
  run('UPDATE domains SET is_primary = 0 WHERE store_id = ?', storeId);
  run("UPDATE domains SET is_primary = 1 WHERE id = ? AND store_id = ? AND status = 'active'", domainId, storeId);
}

// Caddy asks this before issuing a certificate for a hostname
function tlsAllowed(input) {
  const host = normalizeHost(input);
  if (!host) return false;
  if (config.platformHosts.has(host) || host === config.cnameTarget) return true;
  if (host.endsWith(`.${config.platformDomain}`)) {
    const sub = host.slice(0, -(config.platformDomain.length + 1));
    return !!one('SELECT 1 FROM stores WHERE slug = ?', sub);
  }
  return !!one("SELECT 1 FROM domains WHERE hostname = ? AND status = 'active'", host);
}

module.exports = { normalizeHost, isApex, hostLabel, addDomain, checkDomain, setPrimary, tlsAllowed };
