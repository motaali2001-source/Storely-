// Vercel serverless entry point. Every request is routed here (see vercel.json).
// On Vercel, config.js switches to: SQLite in /tmp (rebuilt with the demo store on each cold start),
// stores at /s/<store>, no background jobs. For a permanent production setup see README.
const app = require('../src/app');
const { ensureBootData } = require('../src/db/seed');

ensureBootData();

module.exports = app;
