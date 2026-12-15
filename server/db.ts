import { SQL } from 'bun'

export type Sql = SQL

export function connect(url = process.env.DATABASE_URL): Sql {
  if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and run `bun run db:up`.')
  return new SQL(url)
}

export const json = (v: unknown) => JSON.stringify(v ?? null)

/** jsonb columns may come back parsed or as text, depending on the driver path */
export const parse = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
