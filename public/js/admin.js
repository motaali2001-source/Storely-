(function () {
  'use strict';
  var body = document.body;

  // Mobile sidebar
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-nav-toggle]');
    if (t) { body.classList.toggle('nav-open'); e.stopPropagation(); return; }
    if (body.classList.contains('nav-open') && !e.target.closest('.sidebar')) body.classList.remove('nav-open');
  });

  // Close open dropdown menus when clicking elsewhere
  document.addEventListener('click', function (e) {
    document.querySelectorAll('details[open].store-switch, details[open].user-menu').forEach(function (d) {
      if (!d.contains(e.target)) d.removeAttribute('open');
    });
  });

  // Whole-row links in tables
  document.addEventListener('click', function (e) {
    var row = e.target.closest('tr[data-href]');
    if (!row || e.target.closest('a, button, input, select, label, textarea')) return;
    if (e.metaKey || e.ctrlKey) window.open(row.dataset.href, '_blank');
    else window.location.href = row.dataset.href;
  });

  // Confirmation on destructive buttons / forms
  document.addEventListener('click', function (e) {
    var el = e.target.closest('button[data-confirm], a[data-confirm]');
    if (el && !window.confirm(el.dataset.confirm)) e.preventDefault();
  });
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.dataset && f.dataset.confirm && !window.confirm(f.dataset.confirm)) e.preventDefault();
  });

  // Copy-to-clipboard buttons: data-copy="#inputId"
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]');
    if (!b) return;
    var src = document.querySelector(b.dataset.copy);
    if (!src) return;
    var text = src.value || src.textContent;
    var done = function () {
      var old = b.textContent;
      b.textContent = 'Copied';
      setTimeout(function () { b.textContent = old; }, 1400);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { src.select && src.select(); });
    else { src.select && src.select(); document.execCommand('copy'); done(); }
  });

  // Auto-submit filters
  document.addEventListener('change', function (e) {
    if (e.target.matches('[data-autosubmit]')) e.target.form.submit();
  });

  // Segmented panes: radio inputs with data-pane-switch="group" show [data-pane="value"] in the same group
  function syncPanes(group) {
    var checked = document.querySelector('input[data-pane-switch="' + group + '"]:checked');
    document.querySelectorAll('[data-pane-group="' + group + '"] [data-pane]').forEach(function (p) {
      var on = checked && p.dataset.pane === checked.value;
      p.classList.toggle('show', on);
      p.querySelectorAll('input, select, textarea').forEach(function (i) { i.disabled = !on; });
    });
  }
  var groups = {};
  document.querySelectorAll('input[data-pane-switch]').forEach(function (i) {
    groups[i.dataset.paneSwitch] = true;
    i.addEventListener('change', function () { syncPanes(i.dataset.paneSwitch); });
  });
  Object.keys(groups).forEach(syncPanes);

  // Sales chart tooltip
  document.querySelectorAll('.chart-wrap').forEach(function (wrap) {
    var tip = wrap.querySelector('.tooltip');
    var svg = wrap.querySelector('svg');
    if (!tip || !svg) return;
    function show(hit) {
      var bar = hit.nextElementSibling;
      wrap.querySelectorAll('.bar.hover').forEach(function (b) { b.classList.remove('hover'); });
      if (bar) bar.classList.add('hover');
      tip.innerHTML = '<b>' + hit.dataset.value + '</b><br>' + hit.dataset.orders + ' on ' + hit.dataset.label;
      var r = hit.getBoundingClientRect();
      var w = wrap.getBoundingClientRect();
      var x = Math.min(Math.max(r.left - w.left + r.width / 2, 70), w.width - 70);
      tip.style.left = x + 'px';
      tip.style.top = (svg.getBoundingClientRect().top - w.top + Number(hit.dataset.top) - 6) + 'px';
      tip.classList.add('show');
    }
    function hide() {
      tip.classList.remove('show');
      wrap.querySelectorAll('.bar.hover').forEach(function (b) { b.classList.remove('hover'); });
    }
    wrap.addEventListener('mouseover', function (e) { var h = e.target.closest('.bar-hit'); if (h) show(h); });
    wrap.addEventListener('mouseleave', hide);
    wrap.addEventListener('focusin', function (e) { var h = e.target.closest('.bar-hit'); if (h) show(h); });
    wrap.addEventListener('focusout', hide);
    wrap.addEventListener('touchstart', function (e) { var h = e.target.closest('.bar-hit'); if (h) show(h); }, { passive: true });
  });
})();
