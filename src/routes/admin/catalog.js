// Products, variants, images, collections, inventory and CSV import/export.
const express = require('express');
const multer = require('multer');
const { one, all, run, value, insert, update, tx } = require('../../db');
const { slugify, toPaise, toRupees, int, paginate, nowSql, j } = require('../../lib/helpers');
const { httpError } = require('../../lib/middleware');
const { upload, publicUrl } = require('../../lib/uploads');
const { parseCsv, toCsv } = require('../../services/misc');
const { effectivePlan } = require('../../services/stores');

const router = express.Router();
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

function uniqueSlug(table, storeId, base, excludeId = 0) {
  const root = slugify(base);
  let slug = root;
  let i = 2;
  while (one(`SELECT 1 FROM ${table} WHERE store_id = ? AND slug = ? AND id != ?`, storeId, slug, excludeId)) slug = `${root}-${i++}`;
  return slug;
}

function getProduct(storeId, id) {
  const p = one('SELECT * FROM products WHERE id = ? AND store_id = ?', id, storeId);
  if (!p) throw httpError(404, 'Product not found');
  p.options = j(p.options, []);
  p.images = all('SELECT * FROM product_images WHERE product_id = ? ORDER BY position, id', id);
  p.variants = all('SELECT * FROM variants WHERE product_id = ? ORDER BY position, id', id);
  p.collectionIds = all('SELECT collection_id FROM product_collections WHERE product_id = ?', id).map((r) => r.collection_id);
  return p;
}

const cartesian = (arrays) => arrays.reduce((acc, arr) => acc.flatMap((a) => arr.map((b) => [...a, b])), [[]]);
const tagsOf = (t) => [...new Set(String(t || '').split(',').map((x) => x.trim()).filter(Boolean))].join(', ');

function parseOptions(body) {
  return [1, 2, 3].map((i) => ({
    name: String(body[`option${i}_name`] || '').trim(),
    values: [...new Set(String(body[`option${i}_values`] || '').split(',').map((s) => s.trim()).filter(Boolean))],
  })).filter((o) => o.name && o.values.length);
}

function baseVariant(b) {
  return {
    price: toPaise(b.price) ?? 0, compare_at_price: toPaise(b.compare_at_price), cost: toPaise(b.cost),
    sku: String(b.sku || '').trim() || null, barcode: String(b.barcode || '').trim() || null,
    inventory_qty: int(b.inventory_qty, 0), track_inventory: b.track_inventory ? 1 : 0,
    allow_backorder: b.allow_backorder ? 1 : 0, weight_grams: int(b.weight_grams, 0),
  };
}

function syncVariants(storeId, productId, options, b) {
  const existing = all('SELECT * FROM variants WHERE product_id = ?', productId);
  const base = baseVariant(b);
  if (!options.length) {
    const def = existing.find((v) => !v.option1) || existing[0];
    for (const v of existing) if (!def || v.id !== def.id) run('DELETE FROM variants WHERE id = ?', v.id);
    if (def) update('variants', def.id, { ...base, title: 'Default', option1: null, option2: null, option3: null, position: 0 });
    else insert('variants', { product_id: productId, store_id: storeId, title: 'Default', ...base });
    return;
  }
  const combos = cartesian(options.map((o) => o.values));
  if (combos.length > 100) throw httpError(422, 'A product can have at most 100 variants.');
  const keyOf = (v) => [v.option1, v.option2, v.option3].filter((x) => x !== null && x !== undefined).join(' / ');
  const byKey = new Map(existing.filter((v) => v.option1).map((v) => [keyOf(v), v]));
  const posted = b.variants || {};
  const keep = new Set();
  combos.forEach((combo, idx) => {
    const title = combo.join(' / ');
    const ev = byKey.get(title);
    if (ev) {
      keep.add(ev.id);
      const pv = posted[`v${ev.id}`]; // keys are prefixed with v so qs keeps them as object keys
      const patch = { title, position: idx, track_inventory: base.track_inventory, allow_backorder: base.allow_backorder, weight_grams: base.weight_grams };
      if (pv) {
        Object.assign(patch, {
          price: toPaise(pv.price) ?? ev.price, compare_at_price: toPaise(pv.compare_at_price),
          sku: String(pv.sku || '').trim() || null, inventory_qty: int(pv.inventory_qty, ev.inventory_qty),
        });
      }
      update('variants', ev.id, patch);
    } else {
      insert('variants', {
        product_id: productId, store_id: storeId, title, option1: combo[0], option2: combo[1] ?? null, option3: combo[2] ?? null,
        ...base, sku: base.sku ? `${base.sku}-${combo.map((c) => slugify(c, 12)).join('-')}`.toUpperCase() : null, position: idx,
      });
    }
  });
  for (const v of existing) if (!keep.has(v.id)) run('DELETE FROM variants WHERE id = ?', v.id);
}

function checkProductLimit(store) {
  const plan = effectivePlan(store);
  if (plan.product_limit && value('SELECT COUNT(*) FROM products WHERE store_id = ?', store.id) >= plan.product_limit) {
    throw httpError(402, `Your ${plan.name} plan allows ${plan.product_limit} products. Upgrade your plan in Settings → Plan & billing to add more.`);
  }
}

function saveProduct(req, productId) {
  const b = req.body || {};
  const s = req.store;
  const title = String(b.title || '').trim();
  if (!title) throw httpError(422, 'Product title is required.');
  const options = parseOptions(b);
  const data = {
    title, description: String(b.description || ''), brand: String(b.brand || '').trim() || null,
    product_type: String(b.product_type || '').trim() || null, tags: tagsOf(b.tags),
    status: ['active', 'draft', 'archived'].includes(b.status) ? b.status : 'active', options,
    featured: b.featured ? 1 : 0, hsn: String(b.hsn || '').trim() || null,
    seo_title: String(b.seo_title || '').trim() || null, seo_description: String(b.seo_description || '').trim() || null, updated_at: nowSql(),
  };
  return tx(() => {
    let id = productId;
    const slugInput = String(b.slug || '').trim();
    if (id) {
      const cur = one('SELECT slug FROM products WHERE id = ? AND store_id = ?', id, s.id);
      data.slug = slugInput && slugify(slugInput) !== cur.slug ? uniqueSlug('products', s.id, slugInput, id) : cur.slug;
      update('products', id, data, ' AND store_id = ?', s.id);
    } else {
      checkProductLimit(s);
      data.slug = uniqueSlug('products', s.id, slugInput || title);
      id = insert('products', { store_id: s.id, ...data });
    }
    syncVariants(s.id, id, options, b);
    run('DELETE FROM product_collections WHERE product_id = ?', id);
    for (const cid of [].concat(b.collections || [])) {
      if (one('SELECT 1 FROM collections WHERE id = ? AND store_id = ?', Number(cid), s.id)) run('INSERT OR IGNORE INTO product_collections (product_id, collection_id) VALUES (?, ?)', id, Number(cid));
    }
    let pos = value('SELECT COALESCE(MAX(position), -1) FROM product_images WHERE product_id = ?', id) + 1;
    for (const f of req.files || []) insert('product_images', { product_id: id, url: publicUrl(req, f), position: pos++ });
    for (const u of String(b.image_urls || '').split(/\s+/).filter((x) => /^https?:\/\/\S+$/i.test(x))) insert('product_images', { product_id: id, url: u, position: pos++ });
    return id;
  });
}

// ---------------- Products ----------------
router.get('/products', (req, res) => {
  const s = req.store;
  const q = String(req.query.q || '').trim();
  const status = ['active', 'draft', 'archived'].includes(req.query.status) ? req.query.status : '';
  const where = ['p.store_id = ?'];
  const params = [s.id];
  if (q) {
    where.push('(p.title LIKE ? OR p.tags LIKE ? OR EXISTS (SELECT 1 FROM variants v2 WHERE v2.product_id = p.id AND v2.sku LIKE ?))');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) { where.push('p.status = ?'); params.push(status); }
  const w = where.join(' AND ');
  const pg = paginate(value(`SELECT COUNT(*) FROM products p WHERE ${w}`, ...params), req.query.page, 25);
  const products = all(`SELECT p.*,
      (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position, id LIMIT 1) AS image,
      (SELECT COUNT(*) FROM variants WHERE product_id = p.id) AS variant_count,
      (SELECT SUM(inventory_qty) FROM variants WHERE product_id = p.id AND track_inventory = 1) AS stock,
      (SELECT MIN(price) FROM variants WHERE product_id = p.id) AS min_price,
      (SELECT MAX(price) FROM variants WHERE product_id = p.id) AS max_price
    FROM products p WHERE ${w} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, ...params, pg.per, pg.offset);
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM products WHERE store_id = ? GROUP BY status', s.id).map((r) => [r.status, r.n]));
  res.view('admin/products/index', { title: 'Products', products, pg, q, status, counts });
});

const formLocals = (req, product) => ({
  title: product.id ? product.title : 'Add product',
  product,
  collections: all('SELECT id, title FROM collections WHERE store_id = ? ORDER BY title', req.store.id),
  first: product.variants && product.variants[0] ? product.variants[0] : { track_inventory: 1 },
});

router.get('/products/new', (req, res) => {
  res.view('admin/products/form', formLocals(req, { status: 'active', options: [], images: [], variants: [], collectionIds: [] }));
});

router.post('/products', upload.array('images', 10), (req, res) => {
  const id = saveProduct(req, null);
  req.flash('success', 'Product created.');
  res.redirect(`/admin/products/${id}`);
});

router.get('/products/export.csv', (req, res) => {
  const s = req.store;
  const rows = [['Handle', 'Title', 'Description', 'Status', 'Brand', 'Type', 'Tags', 'Collections', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value', 'SKU', 'Price', 'Compare At Price', 'Cost', 'Stock', 'Weight (g)', 'Image URLs']];
  for (const p of all('SELECT * FROM products WHERE store_id = ? ORDER BY id', s.id)) {
    const opts = j(p.options, []);
    const cols = all('SELECT c.title FROM collections c JOIN product_collections pc ON pc.collection_id = c.id WHERE pc.product_id = ?', p.id).map((c) => c.title).join('; ');
    const imgs = all('SELECT url FROM product_images WHERE product_id = ? ORDER BY position, id', p.id).map((i) => i.url).join(' ');
    all('SELECT * FROM variants WHERE product_id = ? ORDER BY position, id', p.id).forEach((v, i) => {
      const first = i === 0;
      rows.push([p.slug, first ? p.title : '', first ? p.description : '', first ? p.status : '', first ? p.brand : '', first ? p.product_type : '', first ? p.tags : '', first ? cols : '',
        opts[0] ? opts[0].name : '', v.option1 || '', opts[1] ? opts[1].name : '', v.option2 || '', opts[2] ? opts[2].name : '', v.option3 || '',
        v.sku || '', toRupees(v.price), toRupees(v.compare_at_price), toRupees(v.cost), v.inventory_qty, v.weight_grams, first ? imgs : '']);
    });
  }
  res.attachment(`${s.slug}-products.csv`).type('text/csv').send(toCsv(rows));
});

router.get('/products/import', (req, res) => res.view('admin/products/import', { title: 'Import products', result: null }));

router.post('/products/import', csvUpload.single('file'), (req, res) => {
  if (!req.file) throw httpError(422, 'Choose a CSV file to import.');
  const s = req.store;
  const rows = parseCsv(req.file.buffer.toString('utf8'));
  if (rows.length < 2) throw httpError(422, 'The CSV file is empty.');
  const head = rows.shift().map((h) => h.trim().toLowerCase());
  const get = (r, name) => String(r[head.indexOf(name.toLowerCase())] ?? '').trim();
  if (head.indexOf('title') < 0 && head.indexOf('handle') < 0) throw httpError(422, 'The CSV needs at least a "Handle" or "Title" column. Download the sample to see the format.');
  const groups = new Map();
  let lastHandle = null;
  for (const r of rows.slice(0, 5000)) {
    const handle = slugify(get(r, 'Handle') || get(r, 'Title') || lastHandle || '');
    if (!handle || handle === 'item') continue;
    lastHandle = handle;
    if (!groups.has(handle)) groups.set(handle, []);
    groups.get(handle).push(r);
  }
  const result = { created: 0, updated: 0, skipped: [] };
  const plan = effectivePlan(s);
  tx(() => {
    for (const [handle, group] of groups) {
      const f = group[0];
      const optNames = [1, 2, 3].map((i) => get(f, `Option${i} Name`)).filter(Boolean);
      const options = optNames.map((name, i) => ({ name, values: [...new Set(group.map((r) => get(r, `Option${i + 1} Value`)).filter(Boolean))] }));
      const status = ['active', 'draft', 'archived'].includes(get(f, 'Status').toLowerCase()) ? get(f, 'Status').toLowerCase() : 'active';
      const data = { title: get(f, 'Title') || handle, description: get(f, 'Description'), status, brand: get(f, 'Brand') || null, product_type: get(f, 'Type') || null, tags: tagsOf(get(f, 'Tags')), options, updated_at: nowSql() };
      const existing = one('SELECT id FROM products WHERE store_id = ? AND slug = ?', s.id, handle);
      let id;
      if (existing) {
        id = existing.id;
        update('products', id, data);
        result.updated++;
      } else {
        if (plan.product_limit && value('SELECT COUNT(*) FROM products WHERE store_id = ?', s.id) >= plan.product_limit) {
          result.skipped.push(`${handle} (plan limit reached)`);
          continue;
        }
        id = insert('products', { store_id: s.id, slug: handle, ...data });
        result.created++;
      }
      const old = all('SELECT * FROM variants WHERE product_id = ?', id);
      const keyOf = (v) => [v.option1, v.option2, v.option3].filter(Boolean).join(' / ') || 'Default';
      const byKey = new Map(old.map((v) => [keyOf(v), v]));
      const keep = new Set();
      group.forEach((r, pos) => {
        const combo = optNames.map((_, i) => get(r, `Option${i + 1} Value`) || null);
        const title = combo.filter(Boolean).join(' / ') || 'Default';
        const v = {
          title, option1: combo[0] || null, option2: combo[1] || null, option3: combo[2] || null, position: pos,
          price: toPaise(get(r, 'Price')) ?? 0, compare_at_price: toPaise(get(r, 'Compare At Price')), cost: toPaise(get(r, 'Cost')),
          sku: get(r, 'SKU') || null, inventory_qty: int(get(r, 'Stock'), 0), weight_grams: int(get(r, 'Weight (g)'), 0),
        };
        const ev = byKey.get(title);
        if (ev && !keep.has(ev.id)) { update('variants', ev.id, v); keep.add(ev.id); } else keep.add(insert('variants', { product_id: id, store_id: s.id, ...v }));
      });
      for (const v of old) if (!keep.has(v.id)) run('DELETE FROM variants WHERE id = ?', v.id);
      const imgs = get(f, 'Image URLs').split(/[\s|]+/).filter((u) => /^(https?:\/\/|\/uploads\/|\/public\/)\S+$/i.test(u));
      if (imgs.length) {
        run('DELETE FROM product_images WHERE product_id = ?', id);
        imgs.forEach((url, i) => insert('product_images', { product_id: id, url, position: i }));
      }
      const colNames = get(f, 'Collections').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
      if (colNames.length) {
        run('DELETE FROM product_collections WHERE product_id = ?', id);
        for (const name of colNames) {
          const c = one('SELECT id FROM collections WHERE store_id = ? AND title = ? COLLATE NOCASE', s.id, name)
            || { id: insert('collections', { store_id: s.id, title: name, slug: uniqueSlug('collections', s.id, name) }) };
          run('INSERT OR IGNORE INTO product_collections (product_id, collection_id) VALUES (?, ?)', id, c.id);
        }
      }
    }
  });
  res.view('admin/products/import', { title: 'Import products', result });
});

router.get('/products/:id', (req, res) => {
  res.view('admin/products/form', formLocals(req, getProduct(req.store.id, Number(req.params.id))));
});

router.post('/products/:id', upload.array('images', 10), (req, res) => {
  getProduct(req.store.id, Number(req.params.id));
  saveProduct(req, Number(req.params.id));
  req.flash('success', 'Product saved.');
  res.redirect(`/admin/products/${req.params.id}`);
});

router.post('/products/:id/delete', (req, res) => {
  run('DELETE FROM products WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  req.flash('success', 'Product deleted.');
  res.redirect('/admin/products');
});

router.post('/products/:id/images/:imageId/:action', (req, res) => {
  const p = getProduct(req.store.id, Number(req.params.id));
  const img = p.images.find((i) => i.id === Number(req.params.imageId));
  if (img && req.params.action === 'delete') run('DELETE FROM product_images WHERE id = ?', img.id);
  if (img && req.params.action === 'main') {
    tx(() => {
      [img, ...p.images.filter((i) => i.id !== img.id)].forEach((im, i) => run('UPDATE product_images SET position = ? WHERE id = ?', i, im.id));
    });
  }
  res.redirect(`/admin/products/${p.id}#media`);
});

// ---------------- Collections ----------------
router.get('/collections', (req, res) => {
  const collections = all(`SELECT c.*, (SELECT COUNT(*) FROM product_collections pc WHERE pc.collection_id = c.id) AS product_count
    FROM collections c WHERE c.store_id = ? ORDER BY c.sort_order, c.title`, req.store.id);
  res.view('admin/collections/index', { title: 'Collections', collections });
});

function getCollection(req) {
  const c = one('SELECT * FROM collections WHERE id = ? AND store_id = ?', Number(req.params.id), req.store.id);
  if (!c) throw httpError(404, 'Collection not found');
  return c;
}

function collectionData(req) {
  const b = req.body || {};
  const title = String(b.title || '').trim();
  if (!title) throw httpError(422, 'Collection title is required.');
  const data = { title, description: String(b.description || ''), featured: b.featured ? 1 : 0, sort_order: int(b.sort_order, 0) };
  if (req.file) data.image_url = publicUrl(req, req.file);
  else if (/^https?:\/\//.test(String(b.image_url || ''))) data.image_url = b.image_url.trim();
  if (b.remove_image) data.image_url = null;
  return data;
}

router.get('/collections/new', (req, res) => res.view('admin/collections/form', { title: 'Create collection', collection: {}, products: [] }));

router.post('/collections', upload.single('image'), (req, res) => {
  const data = collectionData(req);
  const id = insert('collections', { store_id: req.store.id, slug: uniqueSlug('collections', req.store.id, data.title), ...data });
  req.flash('success', 'Collection created. Add products to it from each product page.');
  res.redirect(`/admin/collections/${id}`);
});

router.get('/collections/:id', (req, res) => {
  const collection = getCollection(req);
  const products = all(`SELECT p.id, p.title, p.status, (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position, id LIMIT 1) AS image
    FROM products p JOIN product_collections pc ON pc.product_id = p.id WHERE pc.collection_id = ? ORDER BY p.title`, collection.id);
  res.view('admin/collections/form', { title: collection.title, collection, products });
});

router.post('/collections/:id', upload.single('image'), (req, res) => {
  const c = getCollection(req);
  update('collections', c.id, collectionData(req));
  req.flash('success', 'Collection saved.');
  res.redirect(`/admin/collections/${c.id}`);
});

router.post('/collections/:id/delete', (req, res) => {
  const c = getCollection(req);
  run('DELETE FROM collections WHERE id = ?', c.id);
  req.flash('success', 'Collection deleted.');
  res.redirect('/admin/collections');
});

// ---------------- Inventory ----------------
router.get('/inventory', (req, res) => {
  const s = req.store;
  const q = String(req.query.q || '').trim();
  const low = req.query.filter === 'low';
  const where = ['v.store_id = ?', 'v.track_inventory = 1'];
  const params = [s.id];
  if (q) { where.push('(p.title LIKE ? OR v.sku LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (low) { where.push('v.inventory_qty <= ?'); params.push(Number(s.settings.low_stock_threshold || 5)); }
  const w = where.join(' AND ');
  const pg = paginate(value(`SELECT COUNT(*) FROM variants v JOIN products p ON p.id = v.product_id WHERE ${w}`, ...params), req.query.page, 50);
  const rows = all(`SELECT v.*, p.title AS product_title, p.id AS pid,
      (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position, id LIMIT 1) AS image
    FROM variants v JOIN products p ON p.id = v.product_id WHERE ${w}
    ORDER BY p.title, v.position LIMIT ? OFFSET ?`, ...params, pg.per, pg.offset);
  res.view('admin/inventory', { title: 'Inventory', rows, pg, q, low });
});

router.post('/inventory', (req, res) => {
  const qty = (req.body && req.body.qty) || {};
  let n = 0;
  tx(() => {
    for (const [id, v] of Object.entries(qty)) {
      if (String(v).trim() === '') continue;
      n += run('UPDATE variants SET inventory_qty = ? WHERE id = ? AND store_id = ?', int(v, 0), Number(String(id).replace(/^v/, '')), req.store.id).changes;
    }
  });
  req.flash('success', `Stock updated for ${n} item${n === 1 ? '' : 's'}.`);
  res.redirect(req.get('Referrer') || '/admin/inventory');
});

module.exports = router;
