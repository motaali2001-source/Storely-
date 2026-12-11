const config = require('./src/config');
const app = require('./src/app');
const { ensureBootData } = require('./src/db/seed');
const { startJobs } = require('./src/services/misc');

ensureBootData();
startJobs();

app.listen(config.port, () => {
  console.log(`\n${config.platformName} is running`);
  console.log(`  Platform + admin : ${config.appUrl}`);
  console.log(`  Super admin      : ${config.appUrl}/superadmin`);
  console.log(`  Stores           : ${config.protocol}//<store>.${config.platformDomain}${config.publicPort ? `:${config.publicPort}` : ''}  (or ${config.appUrl}/s/<store>)\n`);
});
