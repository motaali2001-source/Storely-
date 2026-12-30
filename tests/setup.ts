import { migrate } from '../scripts/migrate.ts'
export default () => migrate(process.env.DATABASE_URL, { reset: true, log: () => {} })
