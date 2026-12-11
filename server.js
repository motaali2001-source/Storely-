const config = require('./src/config');
const app = require('./src/app');
const { ensureBootData } = require('./src/db/seed');
const { startJobs } = require('./src/services/misc');

ensureBootData();

// `node server.js` starts the server. When a host such as Vercel loads this file,
// it gets the app instead (no listening, no background jobs).
if (require.main === module) {
  startJobs();
  app.listen(config.port, () => {
    console.log(`\n${config.platformName} is running`);
    console.log(`  Platform + admin : ${config.appUrl}`);
    console.log(`  Super admin      : ${config.appUrl}/superadmin`);
    console.log(config.storeUrlMode === 'path'
      ? `  Stores           : ${config.appUrl}/s/<store>\n`
      : `  Stores           : ${config.protocol}//<store>.${config.platformDomain}${config.publicPort ? `:${config.publicPort}` : ''}  (or ${config.appUrl}/s/<store>)\n`);
  });
}

module.exports = app;
