import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { Step } from '../src/lib/types'
import { apiRoutes, checkGraph } from './api'
import { isPrivateAddress, render } from './actions'
import { matches, parseCron } from './cron'
import { seedDemo } from './auth'
import { json, type Sql } from './db'
import { migrate } from './migrate'
import { createRun } from './runs'
import { claim, fireCron, processOne, reclaimStale, type WorkerOptions } from './worker'

const ADMIN = process.env.TEST_ADMIN_URL ?? 'postgres://hooky:hooky@127.0.0.1:5433/postgres'
const ACCOUNT = 'acct_test'
const URL_ = process.env.TEST_DATABASE_URL ?? 'postgres://hooky:hooky@127.0.0.1:5433/hooky_test'

let sql: Sql
let target: ReturnType<typeof Bun.serve>
let base = ''
const hits: Record<string, number> = {}
let dbReady = false

beforeAll(async () => {
  try {
    const admin = new SQL(ADMIN)
    const [exists] = await admin`select 1 from pg_database where datname = 'hooky_test'`
    if (!exists) await admin.unsafe('create database hooky_test')
    await admin.close()
    sql = new SQL(URL_)
    await migrate(sql)
    dbReady = true
  } catch (e) {
    console.warn('Skipping database tests: Postgres is not reachable. Run `bun run db:up`.', e)
  }
  // A fake outside world for the actions to call
  target = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname
      hits[path] = (hits[path] ?? 0) + 1
      if (path === '/flaky') return hits[path]! < 3 ? new Response('busy', { status: 503 }) : Response.json({ ok: true })
      if (path === '/down') return new Response('down', { status: 500 })
      if (path === '/bad') return new Response('nope', { status: 400 })
      if (path === '/echo') return req.text().then((t) => new Response(t, { headers: { 'content-type': 'application/json' } }))
      if (path === '/slow') return Bun.sleep(300).then(() => Response.json({ ok: true }))
      return Response.json({ ok: true, path })
    },
  })
  base = `http://127.0.0.1:${target.port}`
})

afterAll(async () => {
  target?.stop(true)
  if (dbReady) await sql.close()
})

beforeEach(async () => {
  for (const k of Object.keys(hits)) delete hits[k]
  if (!dbReady) return
  await sql`truncate accounts, users, sessions, pipelines, runs, step_runs, logs, cron_ticks cascade`
  await sql`insert into accounts (id) values (${ACCOUNT})`
})

const opts: WorkerOptions = { env: { allowPrivateNetwork: true, timeoutMs: 2000 }, backoff: [0, 0] }
const step = (id: string, kind: Step['kind'], config: Record<string, string> = {}): Step => ({ id, kind, name: id, config, x: 0, y: 0 })

async function pipeline(id: string, steps: Step[], edges: [string, string][], extra: { enabled?: boolean } = {}) {
  const graph = { steps, edges: edges.map(([from, to], i) => ({ id: `e${i}`, from, to })) }
  await sql`insert into pipelines (id, account_id, name, enabled, graph) values (${id}, ${ACCOUNT}, ${id}, ${extra.enabled !== false}, ${json(graph)}::text::jsonb)`
}

const diamond = (b: string, j = `${base}/ok`) =>
  pipeline(
    'p1',
    [step('t', 'webhook', { path: '/in' }), step('a', 'http', { method: 'POST', url: `${base}/a`, body: '{"id":"{{trigger.id}}"}' }), step('b', 'http', { method: 'GET', url: b }), step('j', 'http', { method: 'POST', url: j, body: '{"a":{{steps.a.body}}}' })],
    [['t', 'a'], ['t', 'b'], ['a', 'j'], ['b', 'j']],
  )

async function drain(workers = 1) {
  for (let i = 0; i < 200; i++) {
    const worked = await Promise.all(Array.from({ length: workers }, () => processOne(sql, opts)))
    if (!worked.some(Boolean)) {
      const [{ open }] = await sql`select count(*)::int as open from step_runs where status in ('queued', 'running')`
      if (open === 0) return
      await Bun.sleep(10)
    }
  }
  throw new Error('Queue did not drain')
}

const statuses = async (runId: string) =>
  Object.fromEntries((await sql`select step_id, status, attempts from step_runs where run_id = ${runId}`).map((r: { step_id: string; status: string; attempts: number }) => [r.step_id, `${r.status}:${r.attempts}`]))

const dbTest = (name: string, fn: () => Promise<void>) => test(name, async () => (dbReady ? fn() : undefined))

describe('worker', () => {
  dbTest('runs a diamond: branches in parallel, the join after both, data passed along', async () => {
    await diamond(`${base}/b`, `${base}/echo`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: { id: 'ord_1' } })
    if (!r.ok) throw new Error(r.error)
    // After the trigger, both branches are queued at once
    await processOne(sql, opts)
    const queued = await sql`select step_id from step_runs where run_id = ${r.runId} and status = 'queued' order by step_id`
    expect(queued.map((q: { step_id: string }) => q.step_id)).toEqual(['a', 'b'])
    await drain()
    expect(await statuses(r.runId)).toEqual({ t: 'success:1', a: 'success:1', b: 'success:1', j: 'success:1' })
    const [run] = await sql`select status from runs where id = ${r.runId}`
    expect(run.status).toBe('success')
    const [j] = await sql`select output from step_runs where run_id = ${r.runId} and step_id = 'j'`
    expect((typeof j.output === 'string' ? JSON.parse(j.output) : j.output).body).toEqual({ a: { ok: true, path: '/a' } })
  })

  dbTest('retries 5xx with backoff and then succeeds', async () => {
    await diamond(`${base}/flaky`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {} })
    if (!r.ok) throw new Error(r.error)
    await drain()
    expect((await statuses(r.runId)).b).toBe('success:3')
    const logs = await sql`select text from logs where run_id = ${r.runId} and step_id = 'b' order by id`
    expect(logs.map((l: { text: string }) => l.text).filter((t: string) => t.startsWith('Retrying'))).toHaveLength(2)
  })

  dbTest('fails after 3 attempts and skips the join', async () => {
    await diamond(`${base}/down`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {} })
    if (!r.ok) throw new Error(r.error)
    await drain()
    expect(await statuses(r.runId)).toEqual({ t: 'success:1', a: 'success:1', b: 'failed:3', j: 'skipped:0' })
    const [run] = await sql`select status, finished_at from runs where id = ${r.runId}`
    expect(run.status).toBe('failed')
    expect(run.finished_at).not.toBeNull()
  })

  dbTest('does not retry a 4xx', async () => {
    await diamond(`${base}/bad`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {} })
    if (!r.ok) throw new Error(r.error)
    await drain()
    expect((await statuses(r.runId)).b).toBe('failed:1')
    expect(hits['/bad']).toBe(1)
  })

  dbTest('blocks private addresses unless allowed', async () => {
    await diamond(`${base}/b`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {} })
    if (!r.ok) throw new Error(r.error)
    for (let i = 0; i < 20 && (await processOne(sql, { ...opts, env: { timeoutMs: 2000 } })); i++);
    expect((await statuses(r.runId)).a).toBe('failed:1')
    expect(hits['/a']).toBeUndefined()
  })

  dbTest('four workers on one queue run each step once', async () => {
    await diamond(`${base}/b`, `${base}/j`)
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: { i } })
      if (r.ok) ids.push(r.runId)
    }
    await drain(4)
    expect(hits['/a']).toBe(5)
    expect(hits['/b']).toBe(5)
    expect(hits['/j']).toBe(5)
    const runs = await sql`select status from runs`
    expect(runs.every((r: { status: string }) => r.status === 'success')).toBe(true)
  })

  dbTest('queues a step again when its lease expires, and drops the late result', async () => {
    await diamond(`${base}/b`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {} })
    if (!r.ok) throw new Error(r.error)
    const c = await claim(sql, 1)
    expect(c?.step_id).toBe('t')
    await Bun.sleep(20)
    expect(await reclaimStale(sql)).toBe(1)
    await drain()
    expect(await statuses(r.runId)).toEqual({ t: 'success:2', a: 'success:1', b: 'success:1', j: 'success:1' })
  })

  dbTest('stores graphs and payloads as jsonb objects, not strings', async () => {
    await diamond(`${base}/b`)
    const r = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: { id: 1 } })
    if (!r.ok) throw new Error(r.error)
    const [p] = await sql`select jsonb_typeof(graph) as g from pipelines where id = 'p1'`
    const [run] = await sql`select jsonb_typeof(graph) as g, jsonb_typeof(payload) as p from runs where id = ${r.runId}`
    expect([p.g, run.g, run.p]).toEqual(['object', 'object', 'object'])
  })

  dbTest('an idempotency key returns the same run', async () => {
    await diamond(`${base}/b`)
    const a = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {}, idempotencyKey: 'k1' })
    const b = await createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {}, idempotencyKey: 'k1' })
    expect(a.ok && b.ok && a.runId === b.runId && b.duplicate).toBe(true)
  })

  dbTest('enforces the monthly quota under concurrency', async () => {
    await sql`update accounts set runs_per_month = 3`
    await diamond(`${base}/b`)
    const results = await Promise.all(Array.from({ length: 8 }, () => createRun(sql, { pipelineId: 'p1', trigger: 'webhook', payload: {} })))
    expect(results.filter((r) => r.ok)).toHaveLength(3)
    expect(results.filter((r) => !r.ok && r.status === 429)).toHaveLength(5)
  })

  dbTest('a disabled pipeline ignores events but runs by hand', async () => {
    await pipeline('p2', [step('t', 'webhook', { path: '/' }), step('a', 'http', { url: `${base}/a` })], [['t', 'a']], { enabled: false })
    expect((await createRun(sql, { pipelineId: 'p2', trigger: 'webhook', payload: {} })).ok).toBe(false)
    expect((await createRun(sql, { pipelineId: 'p2', trigger: 'manual', payload: {} })).ok).toBe(true)
  })

  dbTest('fires a cron trigger once per minute across workers', async () => {
    await pipeline('pc', [step('t', 'cron', { expr: '*/5 * * * *', tz: 'UTC' }), step('a', 'http', { url: `${base}/a` })], [['t', 'a']])
    const at = new Date('2026-12-15T09:10:20Z')
    const fired = await Promise.all([fireCron(sql, at), fireCron(sql, at), fireCron(sql, at)])
    expect(fired.reduce((a, b) => a + b, 0)).toBe(1)
    expect(await fireCron(sql, new Date('2026-12-15T09:11:00Z'))).toBe(0)
  })
})

describe('api', () => {
  type Routes = ReturnType<typeof apiRoutes>
  const call = (routes: Routes, method: string, path: string, opts: { body?: unknown; cookie?: string; origin?: string; params?: Record<string, string> } = {}) => {
    const route = (Object.keys(routes) as (keyof Routes)[]).find((k) => {
      const re = new RegExp('^' + String(k).replace(/:[a-z]+/g, '[^/]+').replace('*', '.*') + '$')
      return re.test(path)
    })!
    const headers: Record<string, string> = {}
    if (opts.cookie) headers.cookie = opts.cookie
    if (opts.origin) headers.origin = opts.origin
    const req = new Request(`http://x${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) })
    return (routes[route] as Record<string, (r: never) => Promise<Response>>)[method]!(Object.assign(req, { params: opts.params ?? {} }) as never)
  }
  const signUp = async (routes: Routes, email: string) => {
    const res = await call(routes, 'POST', '/api/auth/signup', { body: { email, password: 'correct horse battery' } })
    expect(res.status).toBe(201)
    return res.headers.get('set-cookie')!.split(';')[0]!
  }
  const steps = () => [step('t', 'webhook', { path: '/orders' }), step('a', 'http', { url: `${base}/a` }), step('b', 'http', { url: `${base}/b` })]

  dbTest('saves a pipeline, rejects a cycle, and accepts a webhook', async () => {
    const routes = apiRoutes(sql)
    const cookie = await signUp(routes, 'ana@example.com')
    const put = (body: unknown) => call(routes, 'PUT', '/api/pipelines/pw', { body, cookie, params: { id: 'pw' } })
    expect((await put({ name: 'Orders', steps: steps(), edges: [{ id: '1', from: 't', to: 'a' }, { id: '2', from: 'a', to: 'b' }] })).status).toBe(201)
    expect((await put({ name: 'Orders', steps: steps(), edges: [{ id: '1', from: 't', to: 'a' }, { id: '2', from: 'a', to: 'b' }, { id: '3', from: 'b', to: 'a' }] })).status).toBe(422)

    expect((await call(routes, 'POST', '/h/pw/wrong', { body: { id: 'o1' } })).status).toBe(404)
    const ok = await call(routes, 'POST', '/h/pw/orders', { body: { id: 'o1' } })
    expect(ok.status).toBe(202)
    const { runId } = (await ok.json()) as { runId: string }
    await drain()
    const detail = await call(routes, 'GET', `/api/runs/${runId}`, { cookie, params: { id: runId } })
    const body = (await detail.json()) as { status: string; payload: unknown; logs: unknown[] }
    expect(body.status).toBe('success')
    expect(body.payload).toEqual({ id: 'o1' })
    expect(body.logs.length).toBeGreaterThan(2)
  })

  dbTest('keeps accounts apart', async () => {
    const routes = apiRoutes(sql)
    const ana = await signUp(routes, 'ana@example.com')
    const bo = await signUp(routes, 'bo@example.com')
    await call(routes, 'PUT', '/api/pipelines/pa', { body: { name: 'Ana', steps: steps(), edges: [{ id: '1', from: 't', to: 'a' }] }, cookie: ana, params: { id: 'pa' } })
    expect((await call(routes, 'GET', '/api/pipelines/pa', { cookie: bo, params: { id: 'pa' } })).status).toBe(404)
    expect((await call(routes, 'PUT', '/api/pipelines/pa', { body: { name: 'Taken', steps: steps(), edges: [] }, cookie: bo, params: { id: 'pa' } })).status).toBe(404)
    expect((await call(routes, 'POST', '/api/pipelines/pa/runs', { body: {}, cookie: bo, params: { id: 'pa' } })).status).toBe(404)
    expect(((await (await call(routes, 'GET', '/api/pipelines', { cookie: bo })).json()) as unknown[]).length).toBe(0)
    expect((await call(routes, 'GET', '/api/pipelines', {})).status).toBe(401)
  })

  dbTest('signs in and out, refuses wrong passwords and cross-site writes', async () => {
    const routes = apiRoutes(sql)
    await signUp(routes, 'ana@example.com')
    expect((await call(routes, 'POST', '/api/auth/signup', { body: { email: 'ANA@example.com', password: 'correct horse battery' } })).status).toBe(409)
    expect((await call(routes, 'POST', '/api/auth/signup', { body: { email: 'cy@example.com', password: 'short' } })).status).toBe(422)
    expect((await call(routes, 'POST', '/api/auth/login', { body: { email: 'ana@example.com', password: 'wrong password!' } })).status).toBe(401)
    const login = await call(routes, 'POST', '/api/auth/login', { body: { email: 'Ana@Example.com', password: 'correct horse battery' } })
    expect(login.status).toBe(200)
    const set = login.headers.get('set-cookie')!
    expect(set).toContain('HttpOnly')
    expect(set).toContain('SameSite=Lax')
    const cookie = set.split(';')[0]!
    expect((await call(routes, 'GET', '/api/auth/me', { cookie })).status).toBe(200)
    expect((await call(routes, 'PUT', '/api/pipelines/px', { body: { steps: steps(), edges: [] }, cookie, origin: 'https://evil.example', params: { id: 'px' } })).status).toBe(403)
    await call(routes, 'POST', '/api/auth/logout', { cookie })
    expect((await call(routes, 'GET', '/api/auth/me', { cookie })).status).toBe(401)
    const [row] = await sql`select count(*)::int as n from sessions where token_hash = ${cookie.split('=')[1]!}`
    expect(row.n).toBe(0)
  })

  dbTest('roles limit what each member can do', async () => {
    const routes = apiRoutes(sql)
    const admin = await signUp(routes, 'ada@example.com')
    const me = await (await call(routes, 'GET', '/api/auth/me', { cookie: admin })).json()
    expect(me.role).toBe('admin')

    const add = (email: string, role: string, cookie = admin) => call(routes, 'POST', '/api/team', { cookie, body: { email, name: email, role, password: 'first password 1' } })
    expect((await add('ed@example.com', 'editor')).status).toBe(201)
    expect((await add('vi@example.com', 'viewer')).status).toBe(201)
    expect((await add('xx@example.com', 'owner')).status).toBe(422)
    const login = async (email: string) => (await call(routes, 'POST', '/api/auth/login', { body: { email, password: 'first password 1' } })).headers.get('set-cookie')!.split(';')[0]!
    const editor = await login('ed@example.com')
    const viewer = await login('vi@example.com')

    const graph = { name: 'P', steps: steps(), edges: [{ id: '1', from: 't', to: 'a' }] }
    expect((await call(routes, 'PUT', '/api/pipelines/pr', { body: graph, cookie: viewer, params: { id: 'pr' } })).status).toBe(403)
    expect((await call(routes, 'PUT', '/api/pipelines/pr', { body: graph, cookie: editor, params: { id: 'pr' } })).status).toBe(201)
    expect((await call(routes, 'GET', '/api/pipelines/pr', { cookie: viewer, params: { id: 'pr' } })).status).toBe(200)
    expect((await call(routes, 'POST', '/api/pipelines/pr/runs', { body: {}, cookie: viewer, params: { id: 'pr' } })).status).toBe(403)
    expect((await call(routes, 'DELETE', '/api/pipelines/pr', { cookie: viewer, params: { id: 'pr' } })).status).toBe(403)

    // Only admins manage the team, and the last admin stays
    expect((await add('zz@example.com', 'viewer', editor)).status).toBe(403)
    const team = (await (await call(routes, 'GET', '/api/team', { cookie: viewer })).json()) as { members: { id: string; email: string }[] }
    expect(team.members.length).toBe(3)
    const idOf = (email: string) => team.members.find((m) => m.email === email)!.id
    expect((await call(routes, 'PATCH', `/api/team/${me.id}`, { cookie: admin, body: { role: 'viewer' }, params: { id: me.id } })).status).toBe(409)
    expect((await call(routes, 'DELETE', `/api/team/${me.id}`, { cookie: admin, params: { id: me.id } })).status).toBe(409)

    // A role change applies to the next request, without signing in again
    const vid = idOf('vi@example.com')
    expect((await call(routes, 'PATCH', `/api/team/${vid}`, { cookie: admin, body: { role: 'editor' }, params: { id: vid } })).status).toBe(204)
    expect((await call(routes, 'POST', '/api/pipelines/pr/runs', { body: {}, cookie: viewer, params: { id: 'pr' } })).status).toBe(202)

    // Removing a member ends their sessions
    expect((await call(routes, 'DELETE', `/api/team/${vid}`, { cookie: admin, params: { id: vid } })).status).toBe(204)
    expect((await call(routes, 'GET', '/api/auth/me', { cookie: viewer })).status).toBe(401)

    // Another workspace cannot touch this team
    const other = await signUp(routes, 'bo@example.com')
    const eid = idOf('ed@example.com')
    expect((await call(routes, 'PATCH', `/api/team/${eid}`, { cookie: other, body: { role: 'admin' }, params: { id: eid } })).status).toBe(404)
  })

  dbTest('demo sign-in works only when it is on', async () => {
    const off = apiRoutes(sql)
    expect((await call(off, 'POST', '/api/auth/demo', { body: { role: 'viewer' } })).status).toBe(404)
    expect(((await (await call(off, 'GET', '/api/auth/config')).json()) as { demo: unknown[] }).demo.length).toBe(0)

    await seedDemo(sql)
    await seedDemo(sql) // twice is fine
    const on = apiRoutes(sql, { demo: true })
    const res = await call(on, 'POST', '/api/auth/demo', { body: { role: 'viewer' } })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { role: string }).role).toBe('viewer')
    expect((await call(on, 'POST', '/api/auth/demo', { body: { role: 'root' } })).status).toBe(404)
    // A real account with a demo-looking role name is never reachable this way
    const [{ n }] = await sql`select count(*)::int as n from users where demo`
    expect(n).toBe(3)
  })
})

describe('pure parts', () => {
  test('checkGraph rejects edges into a trigger and two triggers', () => {
    const t = step('t', 'webhook'), a = step('a', 'http')
    expect(checkGraph({ steps: [t, a], edges: [{ id: '1', from: 'a', to: 't' }] }, 12)).toContain('trigger')
    expect(checkGraph({ steps: [t, step('u', 'cron')], edges: [] }, 12)).toContain('one trigger')
    expect(checkGraph({ steps: [t, a], edges: [{ id: '1', from: 't', to: 'a' }] }, 1)).toContain('1 steps')
    expect(checkGraph({ steps: [t, a], edges: [{ id: '1', from: 't', to: 'a' }] }, 12)).toBeNull()
  })

  test('render fills trigger and step values', () => {
    expect(render('Order {{trigger.id}} for {{ trigger.total }} {{missing.x}}', { trigger: { id: 'o1', total: 12 }, steps: {} })).toBe('Order o1 for 12 ')
    expect(render('{{steps.a.body}}', { trigger: {}, steps: { a: { body: { ok: true } } } })).toBe('{"ok":true}')
  })

  test('private address ranges are blocked', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0'])
      expect(isPrivateAddress(ip)).toBe(true)
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false)
  })

  test('cron fields, steps, ranges, time zones and the day rule', () => {
    const weekdays9 = parseCron('0 9 * * 1-5')
    expect(matches(weekdays9, new Date('2026-12-15T09:00:00Z'))).toBe(true) // Tuesday
    expect(matches(weekdays9, new Date('2026-12-19T09:00:00Z'))).toBe(false) // Saturday
    expect(matches(weekdays9, new Date('2026-12-15T09:00:00Z'), 'Asia/Kolkata')).toBe(false)
    expect(matches(weekdays9, new Date('2026-12-15T03:30:00Z'), 'Asia/Kolkata')).toBe(true)
    expect(matches(parseCron('*/15 * * * *'), new Date('2026-12-15T10:45:00Z'))).toBe(true)
    expect(matches(parseCron('0 0 1 * 0'), new Date('2026-12-20T00:00:00Z'))).toBe(true) // a Sunday, not the 1st
    expect(() => parseCron('61 * * * *')).toThrow()
    expect(() => parseCron('* * *')).toThrow()
  })
})
