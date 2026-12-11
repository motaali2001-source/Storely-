// Store-level connections to outside services (payments, shipping, WhatsApp).
// Credentials are encrypted at rest; settings are plain JSON.
const { one, all, insert, update } = require('../db');
const { encryptJSON, decryptJSON } = require('../lib/crypto');
const { j, nowSql } = require('../lib/helpers');

function hydrate(row) {
  if (!row) return null;
  row.creds = decryptJSON(row.credentials);
  row.settings = j(row.settings, {});
  delete row.credentials;
  return row;
}

const getIntegration = (storeId, kind, provider) =>
  hydrate(one('SELECT * FROM integrations WHERE store_id = ? AND kind = ? AND provider = ?', storeId, kind, provider));

const listIntegrations = (storeId, kind) =>
  all('SELECT * FROM integrations WHERE store_id = ? AND kind = ? ORDER BY sort_order, id', storeId, kind).map(hydrate);

// creds: only keys present are changed (routes skip blank secret fields so saved secrets are kept)
function saveIntegration(storeId, kind, provider, { enabled, mode, creds = {}, settings = {} } = {}) {
  const existing = getIntegration(storeId, kind, provider);
  const data = {
    enabled: enabled ? 1 : 0,
    mode: mode === 'live' ? 'live' : 'test',
    credentials: encryptJSON({ ...(existing ? existing.creds : {}), ...creds }),
    settings: { ...(existing ? existing.settings : {}), ...settings },
    updated_at: nowSql(),
  };
  if (existing) update('integrations', existing.id, data);
  else insert('integrations', { store_id: storeId, kind, provider, ...data });
  return getIntegration(storeId, kind, provider);
}

function patchSettings(integration, patch) {
  const settings = { ...integration.settings, ...patch };
  update('integrations', integration.id, { settings, updated_at: nowSql() });
  integration.settings = settings;
  return integration;
}

module.exports = { getIntegration, listIntegrations, saveIntegration, patchSettings };
