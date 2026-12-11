// Payment methods that need no gateway: the merchant collects the money themselves.
const cod = {
  code: 'cod',
  name: 'Cash on Delivery',
  offline: true,
  blurb: 'Customer pays the courier in cash or UPI at the doorstep. Marked paid automatically when delivered.',
  checkoutLabel: 'Cash on Delivery (COD)',
  fields: [],
  required: [],
  settingsFields: [
    { key: 'fee', label: 'COD charge (₹)', type: 'money', help: 'Extra amount added to COD orders. Use 0 for none.' },
    { key: 'max_order', label: 'Hide COD above order value (₹)', type: 'money', help: '0 = no limit. Many stores hide COD above ₹5,000 to cut return-to-origin losses.' },
  ],
};

const manualUpi = {
  code: 'manual_upi',
  name: 'Direct UPI',
  offline: true,
  blurb: 'Show your UPI ID and a QR code after checkout. No gateway fees — you confirm each payment yourself.',
  checkoutLabel: 'Pay by UPI app (GPay, PhonePe, Paytm)',
  fields: [],
  required: [],
  settingsFields: [
    { key: 'upi_id', label: 'UPI ID', placeholder: 'yourbusiness@okhdfcbank' },
    { key: 'payee_name', label: 'Payee name', placeholder: 'Your business name' },
    { key: 'instructions', label: 'Note for customers', type: 'textarea', placeholder: 'Pay the exact amount and send the screenshot on WhatsApp. We confirm within 2 hours.' },
  ],
};

module.exports = { cod, manualUpi };
