(function () {
  'use strict';
  var csrf = (document.querySelector('meta[name="csrf"]') || {}).content;
  var currency = (document.querySelector('meta[name="currency"]') || {}).content || 'INR';
  var fmtCache = {};
  function money(paise) {
    var n = (paise || 0) / 100;
    var frac = Number.isInteger(n) ? 0 : 2;
    var k = currency + frac;
    if (!fmtCache[k]) fmtCache[k] = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: currency, minimumFractionDigits: frac, maximumFractionDigits: 2 });
    return fmtCache[k].format(n);
  }

  // Header: mobile menu + search
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-s-menu]')) document.querySelector('.s-nav').classList.toggle('show');
    var s = e.target.closest('[data-search-toggle]');
    if (s) {
      var bar = document.querySelector('.search-bar');
      bar.classList.toggle('show');
      if (bar.classList.contains('show')) bar.querySelector('input').focus();
    }
  });

  // Quantity steppers
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-step]');
    if (!b) return;
    var input = b.parentElement.querySelector('input');
    input.value = Math.max(1, Math.min(99, (parseInt(input.value, 10) || 1) + Number(b.dataset.step)));
  });

  // Product page: gallery + variant picker
  var gallery = document.querySelector('.gallery');
  if (gallery) {
    gallery.addEventListener('click', function (e) {
      var t = e.target.closest('.thumbs button');
      if (!t) return;
      gallery.querySelector('.main img').src = t.dataset.src;
      gallery.querySelectorAll('.thumbs button').forEach(function (x) { x.classList.toggle('active', x === t); });
    });
  }
  var vdata = document.getElementById('variant-data');
  if (vdata) {
    var variants = JSON.parse(vdata.textContent);
    var form = document.getElementById('buy-form');
    var priceEl = document.querySelector('[data-price]');
    var compareEl = document.querySelector('[data-compare]');
    var offEl = document.querySelector('[data-off]');
    var note = document.querySelector('.stock-note');
    var buttons = form.querySelectorAll('button[type=submit]');
    function current() {
      var picks = [1, 2, 3].map(function (i) {
        var c = form.querySelector('input[name="opt' + i + '"]:checked');
        return c ? c.value : null;
      });
      return variants.find(function (v) {
        return [v.option1, v.option2, v.option3].every(function (val, i) { return picks[i] === null || val === null || val === picks[i]; });
      });
    }
    function update() {
      var v = current();
      form.querySelector('input[name=variant_id]').value = v ? v.id : '';
      if (v) {
        priceEl.textContent = money(v.price);
        var hasCompare = v.compare_at_price && v.compare_at_price > v.price;
        compareEl.textContent = hasCompare ? money(v.compare_at_price) : '';
        offEl.textContent = hasCompare ? Math.round((1 - v.price / v.compare_at_price) * 100) + '% off' : '';
      }
      var ok = v && v.available;
      buttons.forEach(function (b) { b.disabled = !ok; });
      note.textContent = !v ? 'This combination is not available' : !v.available ? 'Out of stock' : v.low ? 'Only ' + v.inventory_qty + ' left — order soon' : 'In stock, ready to ship';
      note.style.color = !ok ? 'var(--bad)' : v.low ? 'var(--warn)' : 'var(--ok)';
    }
    form.addEventListener('change', update);
    update();
  }

  // Checkout: live totals when shipping, payment or discount changes
  var co = document.getElementById('checkout-form');
  if (co) {
    var timer;
    function refresh() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var data = new URLSearchParams(new FormData(co));
        fetch(co.dataset.summary, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-csrf-token': csrf, Accept: 'application/json' }, body: data })
          .then(function (r) { return r.json(); })
          .then(function (s) {
            ['subtotal', 'discount', 'shipping', 'codFee', 'tax', 'total'].forEach(function (k) {
              document.querySelectorAll('[data-sum="' + k + '"]').forEach(function (el) {
                el.textContent = k === 'discount' ? '−' + money(s[k]) : (k === 'shipping' && !s[k] ? 'Free' : money(s[k]));
              });
            });
            document.querySelectorAll('[data-row="discount"]').forEach(function (r) { r.hidden = !s.discount; });
            document.querySelectorAll('[data-row="codFee"]').forEach(function (r) { r.hidden = !s.codFee; });
            var dmsg = document.querySelector('[data-discount-msg]');
            if (dmsg) {
              dmsg.textContent = s.discountError || (s.discountCode ? 'Code ' + s.discountCode + ' applied' : '');
              dmsg.style.color = s.discountError ? 'var(--bad)' : 'var(--ok)';
            }
          })
          .catch(function () {});
      }, 150);
    }
    co.addEventListener('change', function (e) {
      if (e.target.matches('[name=shipping_rate], [name=payment_method]')) refresh();
    });
    var apply = document.querySelector('[data-apply-discount]');
    if (apply) apply.addEventListener('click', refresh);
  }
})();
