const express = require('express');
const config = require('../../config');
const { one, all, run } = require('../../db');
const { httpError } = require('../../lib/middleware');
const domains = require('../../services/domains');
const { subdomainUrl, effectivePlan } = require('../../services/stores');

const router = express.Router();

router.get('/', (req, res) => {
  const list = all('SELECT * FROM domains WHERE store_id = ? ORDER BY is_primary DESC, id', req.store.id)
    .map((d) => ({ ...d, apex: domains.isApex(d.hostname), label: domains.hostLabel(d.hostname) }));
  res.view('admin/domains/index', {
    title: 'Domains', list, freeUrl: subdomainUrl(req.store),
    cnameTarget: config.cnameTarget, serverIp: config.serverIp, verifyPrefix: config.verifyPrefix,
  });
});

router.post('/', async (req, res) => {
  if (!effectivePlan(req.store).price) throw httpError(402, 'Connecting your own domain needs a paid plan. See Plan & billing.');
  try {
    const d = domains.addDomain(req.store, req.body.hostname);
    await domains.checkDomain(d);
    req.flash('success', `${d.hostname} added. Add the DNS records below at your domain provider, then click Verify.`);
  } catch (e) {
    req.flash('error', e.message);
  }
  res.redirect('/admin/domains');
});

function mustDomain(req) {
  const d = one('SELECT * FROM domains WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!d) throw httpError(404, 'Domain not found');
  return d;
}

router.post('/:id/verify', async (req, res) => {
  const d = await domains.checkDomain(mustDomain(req));
  if (d.status === 'active') req.flash('success', `${d.hostname} is connected. SSL is issued automatically on the first visit.`);
  else req.flash('warning', `Not connected yet: ${d.last_error || 'DNS has not updated.'} DNS changes can take up to 24 hours (usually under 30 minutes).`);
  res.redirect('/admin/domains');
});

router.post('/:id/primary', (req, res) => {
  const d = mustDomain(req);
  if (d.status !== 'active') throw httpError(422, 'Only a connected domain can be made primary.');
  domains.setPrimary(req.store.id, d.id);
  req.flash('success', `${d.hostname} is now your primary domain. Other addresses redirect to it.`);
  res.redirect('/admin/domains');
});

router.post('/:id/delete', (req, res) => {
  const d = mustDomain(req);
  run('DELETE FROM domains WHERE id = ?', d.id);
  req.flash('success', `${d.hostname} removed.`);
  res.redirect('/admin/domains');
});

module.exports = router;
