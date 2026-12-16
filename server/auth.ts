import { isRole, ROLES, type Role } from '../src/lib/roles'
import { newId, type Sql } from './db'

export const COOKIE = 'hooky_session'
const SESSION_DAYS = 30
export const MIN_PASSWORD = 10
const MAX_PASSWORD = 200

export interface Session {
  userId: string
  accountId: string
  email: string
  name: string
  role: Role
  accountName: string
  plan: string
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

/** The role is read on every request, so a role change applies at once. */
export async function sessionFor(sql: Sql, token: string | null): Promise<Session | null> {
  if (!token) return null
  const [row] = await sql`
    select u.id, u.account_id, u.email, u.name, u.role, a.name as account_name, a.plan
    from sessions s join users u on u.id = s.user_id join accounts a on a.id = u.account_id
    where s.token_hash = ${hash(token)} and s.expires_at > now()`
  return row
    ? { userId: row.id, accountId: row.account_id, email: row.email, name: row.name, role: row.role, accountName: row.account_name, plan: row.plan }
    : null
}

export async function endSession(sql: Sql, token: string | null) {
  if (token) await sql`delete from sessions where token_hash = ${hash(token)}`
}

export const normalizeEmail = (e: unknown) => (typeof e === 'string' ? e.trim().toLowerCase() : '')
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254
const cleanText = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

type Fail = { error: string; status: number }

function checkCredentials(email: string, password: unknown): Fail | null {
  if (!validEmail(email)) return { error: 'Enter a valid email address', status: 422 }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return { error: `Use a password of ${MIN_PASSWORD} or more characters`, status: 422 }
  if (password.length > MAX_PASSWORD) return { error: `Use a password of ${MAX_PASSWORD} characters or fewer`, status: 422 }
  return null
}

/** Creates a workspace and its first user, who is its admin. */
export async function signUp(sql: Sql, input: { email?: unknown; password?: unknown; name?: unknown; workspace?: unknown }): Promise<{ userId: string } | Fail> {
  const email = normalizeEmail(input.email)
  const bad = checkCredentials(email, input.password)
  if (bad) return bad
  const name = cleanText(input.name, 80) || email.split('@')[0]!
  const workspace = cleanText(input.workspace, 80) || `${name}'s workspace`
  const passwordHash = await Bun.password.hash(input.password as string)
  return sql.begin(async (tx) => {
    const [taken] = await tx`select 1 from users where email = ${email}`
    if (taken) return { error: 'An account with this email already exists', status: 409 }
    const accountId = newId('acct')
    const userId = newId('usr')
    await tx`insert into accounts (id, name) values (${accountId}, ${workspace})`
    await tx`insert into users (id, account_id, email, name, role, password_hash) values (${userId}, ${accountId}, ${email}, ${name}, 'admin', ${passwordHash})`
    return { userId }
  })
}

// A hash to verify against when the email is unknown, so both paths take the same time
const DUMMY = Bun.password.hash('hooky-timing-equalizer')

export async function logIn(sql: Sql, emailIn: unknown, password: unknown): Promise<string | null> {
  const email = normalizeEmail(emailIn)
  const [user] = await sql`select id, password_hash from users where email = ${email}`
  const ok = await Bun.password.verify(typeof password === 'string' ? password.slice(0, MAX_PASSWORD) : '', user?.password_hash ?? (await DUMMY))
  return ok && user ? (user.id as string) : null
}

// ---- Team ----------------------------------------------------------------

export interface Member {
  id: string
  email: string
  name: string
  role: Role
  createdAt: string
}

export async function listMembers(sql: Sql, accountId: string): Promise<Member[]> {
  const rows = await sql`select id, email, name, role, created_at from users where account_id = ${accountId} order by created_at`
  return rows.map((r: Record<string, unknown>) => ({ id: r.id, email: r.email, name: r.name, role: r.role, createdAt: r.created_at }) as Member)
}

/** An admin adds a teammate with a first password, which the admin hands over. */
export async function addMember(sql: Sql, accountId: string, input: { email?: unknown; password?: unknown; name?: unknown; role?: unknown }): Promise<{ member: Member } | Fail> {
  const email = normalizeEmail(input.email)
  const bad = checkCredentials(email, input.password)
  if (bad) return bad
  if (!isRole(input.role)) return { error: `Pick a role: ${ROLES.join(', ')}`, status: 422 }
  const name = cleanText(input.name, 80) || email.split('@')[0]!
  const passwordHash = await Bun.password.hash(input.password as string)
  return sql.begin(async (tx) => {
    const [acct] = await tx`select max_members from accounts where id = ${accountId} for update`
    const [{ n }] = await tx`select count(*)::int as n from users where account_id = ${accountId}`
    if (n >= acct.max_members) return { error: `The plan allows ${acct.max_members} members`, status: 402 }
    const [taken] = await tx`select 1 from users where email = ${email}`
    if (taken) return { error: 'An account with this email already exists', status: 409 }
    const id = newId('usr')
    const [r] = await tx`
      insert into users (id, account_id, email, name, role, password_hash) values (${id}, ${accountId}, ${email}, ${name}, ${input.role as Role}, ${passwordHash})
      returning id, email, name, role, created_at`
    return { member: { id: r.id, email: r.email, name: r.name, role: r.role, createdAt: r.created_at } }
  })
}

/** Changes a role or removes a member, but never leaves a workspace without an admin. */
export async function changeMember(sql: Sql, accountId: string, userId: string, change: { role: Role } | { remove: true }): Promise<{ ok: true } | Fail> {
  return sql.begin(async (tx) => {
    // Lock the workspace's users, so two admins cannot demote each other at once
    const users = await tx`select id, role from users where account_id = ${accountId} order by id for update`
    const target = users.find((u: { id: string }) => u.id === userId)
    if (!target) return { error: 'Member not found', status: 404 }
    const admins = users.filter((u: { role: string }) => u.role === 'admin').length
    const losesAdmin = target.role === 'admin' && ('remove' in change || change.role !== 'admin')
    if (losesAdmin && admins === 1) return { error: 'Keep at least one admin', status: 409 }
    if ('remove' in change) await tx`delete from users where id = ${userId} and account_id = ${accountId}`
    else await tx`update users set role = ${change.role} where id = ${userId} and account_id = ${accountId}`
    return { ok: true as const }
  })
}

// ---- Demo workspace --------------------------------------------------------

export const DEMO_USERS: { role: Role; name: string; email: string }[] = [
  { role: 'admin', name: 'Ada Admin', email: 'admin@demo.hooky.dev' },
  { role: 'editor', name: 'Eli Editor', email: 'editor@demo.hooky.dev' },
  { role: 'viewer', name: 'Vic Viewer', email: 'viewer@demo.hooky.dev' },
]

/**
 * Creates a demo workspace with one user per role. Their passwords are random
 * and never shown: the demo sign-in endpoint is the only way in, and it exists
 * only while DEMO_ACCOUNTS is on.
 */
export async function seedDemo(sql: Sql) {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(734212)`
    const [found] = await tx`select account_id from users where email = ${DEMO_USERS[0]!.email}`
    const accountId = found?.account_id ?? newId('acct')
    if (!found) await tx`insert into accounts (id, name, max_members) values (${accountId}, 'Demo workspace', 10)`
    for (const u of DEMO_USERS) {
      const [exists] = await tx`select 1 from users where email = ${u.email}`
      if (exists) continue
      const passwordHash = await Bun.password.hash(newToken())
      await tx`insert into users (id, account_id, email, name, role, password_hash, demo) values (${newId('usr')}, ${accountId}, ${u.email}, ${u.name}, ${u.role}, ${passwordHash}, true)`
    }
  })
}

export async function demoUser(sql: Sql, role: unknown): Promise<string | null> {
  if (!isRole(role)) return null
  const email = DEMO_USERS.find((u) => u.role === role)!.email
  const [u] = await sql`select id from users where email = ${email} and demo`
  return (u?.id as string) ?? null
}

/** A fixed window limit in memory: enough for one process, replace with Postgres for several. */
export function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; until: number }>()
  return (key: string) => {
    const now = Date.now()
    const h = hits.get(key)
    if (!h || h.until < now) {
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k)
      hits.set(key, { n: 1, until: now + windowMs })
      return true
    }
    h.n++
    return h.n <= max
  }
}
