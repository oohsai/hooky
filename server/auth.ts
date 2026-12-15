import { newId, type Sql } from './db'

export const COOKIE = 'hooky_session'
const SESSION_DAYS = 30
const MIN_PASSWORD = 10

export interface Session {
  userId: string
  accountId: string
  email: string
}

const hash = (token: string) => new Bun.CryptoHasher('sha256').update(token).digest('hex')

function newToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
}

export function cookieHeader(token: string, secure: boolean, maxAgeDays = SESSION_DAYS) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeDays * 86400}${secure ? '; Secure' : ''}`
}

/** The session token from the cookie, or from `Authorization: Bearer` for scripts. */
export function tokenFrom(req: Request): string | null {
  const auth = req.headers.get('authorization')
  if (auth?.startsWith('Bearer ')) return auth.slice(7)
  const m = req.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))
  return m?.[1] ?? null
}

export async function startSession(sql: Sql, userId: string): Promise<string> {
  const token = newToken()
  await sql`insert into sessions (token_hash, user_id, expires_at) values (${hash(token)}, ${userId}, now() + ${SESSION_DAYS} * interval '1 day')`
  return token
}

export async function sessionFor(sql: Sql, token: string | null): Promise<Session | null> {
  if (!token) return null
  const [row] = await sql`
    select u.id, u.account_id, u.email from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${hash(token)} and s.expires_at > now()`
  return row ? { userId: row.id, accountId: row.account_id, email: row.email } : null
}

export async function endSession(sql: Sql, token: string | null) {
  if (token) await sql`delete from sessions where token_hash = ${hash(token)}`
}

const normalizeEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '')
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254

export async function signUp(sql: Sql, emailIn: unknown, password: unknown): Promise<{ userId: string } | { error: string; status: number }> {
  const email = normalizeEmail(emailIn)
  if (!validEmail(email)) return { error: 'Enter a valid email address', status: 422 }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return { error: `Use a password of ${MIN_PASSWORD} or more characters`, status: 422 }
  const passwordHash = await Bun.password.hash(password)
  return sql.begin(async (tx) => {
    const [taken] = await tx`select 1 from users where email = ${email}`
    if (taken) return { error: 'An account with this email already exists', status: 409 }
    const accountId = newId('acct')
    const userId = newId('usr')
    await tx`insert into accounts (id) values (${accountId})`
    await tx`insert into users (id, account_id, email, password_hash) values (${userId}, ${accountId}, ${email}, ${passwordHash})`
    return { userId }
  })
}

// A hash to verify against when the email is unknown, so both paths take the same time
const DUMMY = Bun.password.hash('hooky-timing-equalizer')

export async function logIn(sql: Sql, emailIn: unknown, password: unknown): Promise<string | null> {
  const email = normalizeEmail(emailIn)
  const [user] = await sql`select id, password_hash from users where email = ${email}`
  const ok = await Bun.password.verify(typeof password === 'string' ? password : '', user?.password_hash ?? (await DUMMY))
  return ok && user ? (user.id as string) : null
}

/** A fixed window limit in memory: enough for one process, replace with Postgres for several. */
export function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; until: number }>()
  return (key: string) => {
    const now = Date.now()
    const h = hits.get(key)
    if (!h || h.until < now) {
      hits.set(key, { n: 1, until: now + windowMs })
      return true
    }
    h.n++
    return h.n <= max
  }
}
