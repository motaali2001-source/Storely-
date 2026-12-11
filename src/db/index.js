const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('../config');

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new Database(path.join(config.dataDir, process.env.DB_FILE || 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

// ---- Migrations: every .sql file in ./migrations runs once, in name order ----
db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
const migDir = path.join(__dirname, 'migrations');
for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
  const done = db.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(file);
  if (done) continue;
  db.transaction(() => {
    db.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  })();
  console.log(`[db] applied migration ${file}`);
}

// ---- Tiny query helpers (prepared statements are cached) ----
const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}
function clean(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object' && !Buffer.isBuffer(v)) return JSON.stringify(v);
  return v;
}
const one = (sql, ...p) => stmt(sql).get(...p.map(clean));
const all = (sql, ...p) => stmt(sql).all(...p.map(clean));
const run = (sql, ...p) => stmt(sql).run(...p.map(clean));
const value = (sql, ...p) => {
  const row = one(sql, ...p);
  return row ? Object.values(row)[0] : undefined;
};

function insert(table, data) {
  const keys = Object.keys(data);
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
  return Number(stmt(sql).run(...keys.map((k) => clean(data[k]))).lastInsertRowid);
}

// update('products', id, {title}, ' AND store_id = ?', storeId)
function update(table, id, data, extraWhere = '', ...extra) {
  const keys = Object.keys(data);
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?${extraWhere}`;
  return stmt(sql).run(...keys.map((k) => clean(data[k])), id, ...extra.map(clean)).changes;
}

const tx = (fn) => db.transaction(fn)();

module.exports = { db, one, all, run, value, insert, update, tx };
