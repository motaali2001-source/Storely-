// Payment provider registry. To add a gateway (e.g. PhonePe), create a module with the same
// shape (code, name, fields, required, start, callback, webhook) and add it to PROVIDERS.
const { listIntegrations } = require('../integrations');
const { cod, manualUpi } = require('./offline');

const PROVIDERS = [require('./razorpay'), require('./cashfree'), require('./payu'), require('./stripe'), manualUpi, cod];
const byCode = Object.fromEntries(PROVIDERS.map((p) => [p.code, p]));
const get = (code) => byCode[code];

function isConfigured(provider, integration) {
  if (!integration) return false;
  if (provider.code === 'manual_upi') return !!integration.settings.upi_id;
  return (provider.required || []).every((k) => integration.creds[k]);
}

// Methods a customer can pick at checkout for this order value
function enabledMethods(store, total) {
  const ints = Object.fromEntries(listIntegrations(store.id, 'payment').map((i) => [i.provider, i]));
  return PROVIDERS.filter((p) => {
    const i = ints[p.code];
    if (!i || !i.enabled || !isConfigured(p, i)) return false;
    if (p.code === 'cod') {
      const max = Number(i.settings.max_order || 0);
      return !max || total <= max;
    }
    return true;
  }).map((p) => ({
    code: p.code, name: p.name, offline: !!p.offline,
    label: (ints[p.code].settings.display_name || '').trim() || p.checkoutLabel,
    fee: p.code === 'cod' ? Number(ints[p.code].settings.fee || 0) : 0,
  }));
}

module.exports = { PROVIDERS, get, isConfigured, enabledMethods };
