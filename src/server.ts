import index from './index.html'
import { apiRoutes } from '../server/api'
import { seedDemo } from '../server/auth'
import { connect } from '../server/db'
import { migrate } from '../server/migrate'

// Sign-in, the API and webhooks all need Postgres
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env and run `bun run db:up`.')
  process.exit(1)
}

const production = process.env.NODE_ENV === 'production'
const demo = process.env.DEMO_ACCOUNTS === 'true'
const sql = connect()
await migrate(sql)
if (demo) await seedDemo(sql)

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: { ...apiRoutes(sql, { secureCookies: production, demo }), '/*': index },
  development: production ? false : { hmr: true, console: true },
})

console.log(`Hooky running at ${server.url}${demo ? ' (demo accounts on)' : ''}`)
