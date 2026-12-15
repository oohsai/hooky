import index from './index.html'
import { apiRoutes } from '../server/api'
import { connect } from '../server/db'
import { migrate } from '../server/migrate'

// The API and webhook endpoints need Postgres; without DATABASE_URL the UI still runs on local data
let api = {}
if (process.env.DATABASE_URL) {
  const sql = connect()
  await migrate(sql)
  api = apiRoutes(sql, { secureCookies: process.env.NODE_ENV === 'production' })
}

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: { ...api, '/*': index },
  development: { hmr: true, console: true },
})

console.log(`Hooky running at ${server.url}${process.env.DATABASE_URL ? ' (API on)' : ' (no DATABASE_URL: API off)'}`)
