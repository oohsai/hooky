import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { connect, type Sql } from './db'

const DIR = join(import.meta.dir, 'migrations')

export async function migrate(sql: Sql) {
  await sql.begin(async (tx) => {
    // Several app or worker processes may start at once
    await tx`select pg_advisory_xact_lock(734211)`
    await tx`create table if not exists schema_migrations (version int primary key, applied_at timestamptz not null default now())`
    const done = new Set((await tx`select version from schema_migrations`).map((r: { version: number }) => r.version))
    const files = (await readdir(DIR)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort()
    for (const f of files) {
      const version = parseInt(f, 10)
      if (done.has(version)) continue
      await tx.unsafe(await Bun.file(join(DIR, f)).text())
      await tx`insert into schema_migrations (version) values (${version})`
    }
  })
}

if (import.meta.main) {
  const sql = connect()
  await migrate(sql)
  console.log('Migrations applied')
  await sql.close()
}
