// Encrypts integration credentials (API keys, tokens) at rest with AES-256-GCM.
// The key is derived from APP_SECRET, so keep APP_SECRET stable once you go live.
const crypto = require('crypto');
const config = require('../config');

const key = crypto.createHash('sha256').update(`creds:${config.appSecret}`).digest();

function encryptJSON(obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(obj || {}), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

function decryptJSON(str) {
  if (!str) return {};
  try {
    const [, iv, tag, data] = str.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8'));
  } catch (e) {
    console.error('[crypto] could not decrypt credentials (did APP_SECRET change?)');
    return {};
  }
}

const hmacHex = (secret, payload) => crypto.createHmac('sha256', secret).update(payload).digest('hex');
const hmacB64 = (secret, payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64');
const sha512 = (s) => crypto.createHash('sha512').update(s).digest('hex');

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
}

const randomToken = (bytes = 16) => crypto.randomBytes(bytes).toString('hex');

module.exports = { encryptJSON, decryptJSON, hmacHex, hmacB64, sha512, safeEqual, randomToken };
