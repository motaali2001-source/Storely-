// PayU India hosted checkout (form POST with SHA-512 hash; response hash verified on return).
const { sha512, safeEqual, randomToken } = require('../../lib/crypto');
const { phone10 } = require('../../lib/helpers');

const action = (mode) => (mode === 'live' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment');

// key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT
const requestHash = (c, f) => sha512([c.merchant_key, f.txnid, f.amount, f.productinfo, f.firstname, f.email,
  f.udf1 || '', f.udf2 || '', f.udf3 || '', f.udf4 || '', f.udf5 || '', '', '', '', '', '', c.merchant_salt].join('|'));

// SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key
function responseHash(c, b) {
  let s = [c.merchant_salt, b.status, '', '', '', '', '', b.udf5 || '', b.udf4 || '', b.udf3 || '', b.udf2 || '', b.udf1 || '',
    b.email, b.firstname, b.productinfo, b.amount, b.txnid, c.merchant_key].join('|');
  if (b.additionalCharges) s = `${b.additionalCharges}|${s}`;
  return sha512(s);
}

module.exports = {
  code: 'payu',
  name: 'PayU',
  blurb: 'Cards, UPI, netbanking, EMI and wallets through PayU India.',
  checkoutLabel: 'Cards, UPI, Netbanking & EMI',
  docs: 'https://onboarding.payu.in/app/account',
  fields: [
    { key: 'merchant_key', label: 'Merchant key' },
    { key: 'merchant_salt', label: 'Merchant salt (v1)', secret: true },
  ],
  required: ['merchant_key', 'merchant_salt'],
  requestHash,
  responseHash,

  async start({ order, integration, urls }) {
    const c = integration.creds;
    const f = {
      key: c.merchant_key,
      txnid: `T${order.id}x${randomToken(4)}`,
      amount: (order.total / 100).toFixed(2),
      productinfo: `Order ${order.number}`,
      firstname: String(order.customer_name || 'Customer').split(' ')[0].replace(/[^A-Za-z ]/g, '') || 'Customer',
      email: order.email,
      phone: phone10(order.phone),
      surl: urls.callback,
      furl: urls.callback,
      udf1: String(order.id),
    };
    f.hash = requestHash(c, f);
    return { gatewayOrderId: f.txnid, view: { kind: 'form', action: action(integration.mode), fields: f } };
  },

  async callback({ req, integration }) {
    const b = req.body || {};
    if (!b.txnid || !b.hash) return { paid: false, error: 'Missing payment response.' };
    if (!safeEqual(responseHash(integration.creds, b), b.hash)) return { paid: false, gatewayOrderId: b.txnid, error: 'Payment response could not be verified.' };
    if (b.status === 'success') return { paid: true, gatewayOrderId: b.txnid, paymentId: b.mihpayid, amount: Math.round(Number(b.amount) * 100) };
    return { paid: false, gatewayOrderId: b.txnid, error: b.error_Message || b.field9 || 'Payment failed.' };
  },

  // PayU webhooks post the same fields as the browser response
  webhook({ body, integration }) {
    if (!body.txnid || !body.hash || !safeEqual(responseHash(integration.creds, body), body.hash)) throw new Error('Invalid hash');
    return { gatewayOrderId: body.txnid, paid: body.status === 'success', paymentId: body.mihpayid, amount: Math.round(Number(body.amount) * 100), error: body.error_Message };
  },
};
