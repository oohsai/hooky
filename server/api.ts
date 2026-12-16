import { SPECS } from '../src/lib/catalog'
import { connectError, isTrigger, topoOrder } from '../src/lib/dag'
import type { Pipeline, Step } from '../src/lib/types'
import { can, denied, isRole, type Permission } from '../src/lib/roles'
import {
  addMember, changeMember, cookieHeader, DEMO_USERS, demoUser, endSession, limiter, listMembers, logIn, MIN_PASSWORD, sessionFor, signUp, startSession,
  tokenFrom, type Session,
} from './auth'
import { json, parse, type Sql } from './db'
import { createRun, type Graph } from './runs'

const MAX_PAYLOAD = 256 * 1024

const err = (status: number, error: string) => Response.json({ error }, { status })

async function readJson(req: Request): Promise<unknown | Response> {
  const text = await req.text()
  if (text.length > MAX_PAYLOAD) return err(413, 'Payload is larger than 256 KB')
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return err(400, 'Body is not valid JSON')
  }
}

/** Checks a graph sent by the editor. Returns a reason, or null when it is valid. */
export function checkGraph(g: unknown, maxSteps: number): string | null {
  if (!g || typeof g !== 'object') return 'Missing graph'
  const { steps, edges } = g as Graph
  if (!Array.isArray(steps) || !Array.isArray(edges)) return 'Graph needs steps and edges arrays'
  if (steps.length > maxSteps) return `The plan allows ${maxSteps} steps in a pipeline`
  const ids = new Set<string>()
  for (const s of steps as Step[]) {
    if (typeof s?.id !== 'string' || ids.has(s.id)) return 'Each step needs a unique id'
    ids.add(s.id)
    if (!(s.kind in SPECS)) return `Unknown step kind "${s.kind}"`
    if (typeof s.config !== 'object' || Object.values(s.config ?? {}).some((v) => typeof v !== 'string')) return `Step "${s.id}" has a bad config`
  }
  if (steps.filter(isTrigger).length > 1) return 'Use one trigger for each pipeline'
  const p = { steps, edges: [] as Graph['edges'] } as unknown as Pipeline
  for (const e of edges) {
    if (!ids.has(e?.from) || !ids.has(e?.to)) return 'An edge points at a missing step'
    const why = connectError(p, e.from, e.to)
    if (why) return why
    p.edges.push(e)
  }
  try {
    topoOrder(steps, edges)
  } catch {
    return 'Pipeline has a cycle'
  }
  return null
}

const pipelineOut = (r: Record<string, unknown>) => {
  const g = parse<Graph>(r.graph)
  return { id: r.id, name: r.name, enabled: r.enabled, version: r.version, steps: g.steps, edges: g.edges, createdAt: r.created_at, updatedAt: r.updated_at }
}

type Req = Bun.BunRequest<any>

/** A request that changes data with a cookie must come from this site. */
function crossSite(req: Request) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.headers.get('authorization')) return false
  const origin = req.headers.get('origin')
  return !!origin && origin !== new URL(req.url).origin
}

const clientIp = (req: Request) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'

const me = (s: Session) => ({
  id: s.userId,
  email: s.email,
  name: s.name,
  role: s.role,
  workspace: { id: s.accountId, name: s.accountName, plan: s.plan },
})

const NO_STORE = { 'cache-control': 'no-store' }

export function apiRoutes(sql: Sql, opts: { secureCookies?: boolean; demo?: boolean } = {}) {
  const loginLimit = limiter(10, 60_000)

  const guard = (h: (req: Req) => Promise<Response>) => async (req: Req) => {
    if (crossSite(req)) return err(403, 'Cross-site request refused')
    try {
      return await h(req)
    } catch (e) {
      console.error(e)
      return err(500, 'Internal error')
    }
  }
  const authed = (h: (req: Req, s: Session) => Promise<Response>, need: Permission = 'view') =>
    guard(async (req) => {
      const s = await sessionFor(sql, tokenFrom(req))
      if (!s) return err(401, 'Sign in first')
      return can(s.role, need) ? h(req, s) : err(403, denied(need))
    })

  const withSession = async (userId: string, status = 200) => {
    const token = await startSession(sql, userId)
    const s = await sessionFor(sql, token)
    return Response.json(me(s!), { status, headers: { ...NO_STORE, 'set-cookie': cookieHeader(token, !!opts.secureCookies) } })
  }

  return {
    '/api/health': { GET: async () => Response.json({ ok: true, db: (await sql`select 1 as ok`)[0].ok === 1 }) },

    '/api/auth/signup': {
      POST: guard(async (req) => {
        if (!loginLimit(`signup:${clientIp(req)}`)) return err(429, 'Too many attempts. Wait a minute.')
        const b = (await readJson(req)) as { email?: unknown; password?: unknown; name?: unknown; workspace?: unknown } | Response
        if (b instanceof Response) return b
        const r = await signUp(sql, b)
        return 'error' in r ? err(r.status, r.error) : withSession(r.userId, 201)
      }),
    },
    '/api/auth/login': {
      POST: guard(async (req) => {
        const b = (await readJson(req)) as { email?: unknown; password?: unknown } | Response
        if (b instanceof Response) return b
        if (!loginLimit(`login:${clientIp(req)}`) || !loginLimit(`login:${String(b.email).toLowerCase()}`)) return err(429, 'Too many attempts. Wait a minute.')
        const userId = await logIn(sql, b.email, b.password)
        return userId ? withSession(userId) : err(401, 'Email or password is wrong')
      }),
    },
    '/api/auth/logout': {
      POST: guard(async (req) => {
        await endSession(sql, tokenFrom(req))
        return new Response(null, { status: 204, headers: { 'set-cookie': cookieHeader('', !!opts.secureCookies, 0) } })
      }),
    },
    '/api/auth/me': {
      GET: authed(async (_req, s) => Response.json(me(s), { headers: NO_STORE })),
    },
    // What the sign-in page may offer: demo roles only while DEMO_ACCOUNTS is on
    '/api/auth/config': {
      GET: async () => Response.json({ minPassword: MIN_PASSWORD, demo: opts.demo ? DEMO_USERS.map(({ role, name }) => ({ role, name })) : [] }),
    },
    '/api/auth/demo': {
      POST: guard(async (req) => {
        if (!opts.demo) return err(404, 'Demo accounts are off')
        if (!loginLimit(`demo:${clientIp(req)}`)) return err(429, 'Too many attempts. Wait a minute.')
        const b = (await readJson(req)) as { role?: unknown } | Response
        if (b instanceof Response) return b
        const userId = await demoUser(sql, b.role)
        return userId ? withSession(userId) : err(404, 'No demo account for this role')
      }),
    },

    '/api/team': {
      GET: authed(async (_req, s) => {
        const [acct] = await sql`select max_members from accounts where id = ${s.accountId}`
        return Response.json({ members: await listMembers(sql, s.accountId), maxMembers: acct.max_members })
      }),
      POST: authed(async (req, s) => {
        const b = (await readJson(req)) as Record<string, unknown> | Response
        if (b instanceof Response) return b
        const r = await addMember(sql, s.accountId, b)
        return 'error' in r ? err(r.status, r.error) : Response.json(r.member, { status: 201 })
      }, 'manage_members'),
    },
    '/api/team/:id': {
      PATCH: authed(async (req, s) => {
        const b = (await readJson(req)) as { role?: unknown } | Response
        if (b instanceof Response) return b
        if (!isRole(b.role)) return err(422, 'Pick a valid role')
        const r = await changeMember(sql, s.accountId, req.params.id, { role: b.role })
        return 'error' in r ? err(r.status, r.error) : new Response(null, { status: 204 })
      }, 'manage_members'),
      DELETE: authed(async (req, s) => {
        if (req.params.id === s.userId) return err(409, 'You cannot remove yourself')
        const r = await changeMember(sql, s.accountId, req.params.id, { remove: true })
        return 'error' in r ? err(r.status, r.error) : new Response(null, { status: 204 })
      }, 'manage_members'),
    },

    '/api/pipelines': {
      GET: authed(async (_req, s) => {
        const rows = await sql`select * from pipelines where account_id = ${s.accountId} order by created_at desc`
        return Response.json(rows.map(pipelineOut))
      }),
    },

    '/api/pipelines/:id': {
      GET: authed(async (req, s) => {
        const [r] = await sql`select * from pipelines where id = ${req.params.id} and account_id = ${s.accountId}`
        return r ? Response.json(pipelineOut(r)) : err(404, 'Pipeline not found')
      }),
      // Create or replace. Each save is a new version; runs keep the graph they started with
      PUT: authed(async (req, s) => {
        const body = await readJson(req)
        if (body instanceof Response) return body
        const b = body as { name?: string; enabled?: boolean; steps?: unknown; edges?: unknown }
        return sql.begin(async (tx) => {
          const [acct] = await tx`select max_pipelines, max_steps from accounts where id = ${s.accountId} for update`
          const graph = { steps: b.steps, edges: b.edges }
          const why = checkGraph(graph, acct.max_steps)
          if (why) return err(422, why)
          const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : 'Untitled pipeline'
          const [existing] = await tx`select account_id from pipelines where id = ${req.params.id}`
          if (existing && existing.account_id !== s.accountId) return err(404, 'Pipeline not found')
          if (existing) {
            const [r] = await tx`
              update pipelines set name = ${name}, enabled = ${b.enabled !== false}, graph = ${json(graph)}::text::jsonb, version = version + 1, updated_at = now()
              where id = ${req.params.id} and account_id = ${s.accountId} returning *`
            return r ? Response.json(pipelineOut(r)) : err(404, 'Pipeline not found')
          }
          const [{ n }] = await tx`select count(*)::int as n from pipelines where account_id = ${s.accountId}`
          if (n >= acct.max_pipelines) return err(402, `The plan allows ${acct.max_pipelines} pipelines`)
          const [r] = await tx`
            insert into pipelines (id, account_id, name, enabled, graph) values (${req.params.id}, ${s.accountId}, ${name}, ${b.enabled !== false}, ${json(graph)}::text::jsonb)
            returning *`
          return Response.json(pipelineOut(r), { status: 201 })
        })
      }, 'edit_pipelines'),
      DELETE: authed(async (req, s) => {
        const rows = await sql`delete from pipelines where id = ${req.params.id} and account_id = ${s.accountId} returning id`
        return rows.length ? new Response(null, { status: 204 }) : err(404, 'Pipeline not found')
      }, 'edit_pipelines'),
    },

    '/api/pipelines/:id/runs': {
      POST: authed(async (req, s) => {
        const body = await readJson(req)
        if (body instanceof Response) return body
        const r = await createRun(sql, { pipelineId: req.params.id, accountId: s.accountId, trigger: 'manual', payload: body, idempotencyKey: req.headers.get('idempotency-key') })
        return r.ok ? Response.json({ runId: r.runId, duplicate: !!r.duplicate }, { status: r.duplicate ? 200 : 202 }) : err(r.status, r.error)
      }, 'run_pipelines'),
    },

    '/api/runs': {
      GET: authed(async (req, s) => {
        const pipeline = new URL(req.url).searchParams.get('pipeline')
        const rows = pipeline
          ? await sql`select r.id, r.pipeline_id, p.name, r.trigger, r.status, r.created_at, r.finished_at from runs r join pipelines p on p.id = r.pipeline_id
                      where r.account_id = ${s.accountId} and r.pipeline_id = ${pipeline} order by r.created_at desc limit 100`
          : await sql`select r.id, r.pipeline_id, p.name, r.trigger, r.status, r.created_at, r.finished_at from runs r join pipelines p on p.id = r.pipeline_id
                      where r.account_id = ${s.accountId} order by r.created_at desc limit 100`
        return Response.json(rows)
      }),
    },

    '/api/runs/:id': {
      GET: authed(async (req, s) => {
        const [run] = await sql`select * from runs where id = ${req.params.id} and account_id = ${s.accountId}`
        if (!run) return err(404, 'Run not found')
        const steps = await sql`select step_id, status, attempts, started_at, finished_at, output from step_runs where run_id = ${run.id}`
        const logs = await sql`select step_id, at, level, text from logs where run_id = ${run.id} order by id`
        return Response.json({ ...run, graph: parse(run.graph), payload: parse(run.payload), steps: steps.map((s: Record<string, unknown>) => ({ ...s, output: parse(s.output) })), logs })
      }),
    },

    // Unknown API paths answer JSON, not the app's HTML
    '/api/*': () => err(404, 'Not found'),

    // Webhook trigger: POST /h/<pipeline id>/<path from the trigger step>
    '/h/*': {
      POST: async (req: Request) => {
        const rest = new URL(req.url).pathname.slice(3)
        const slash = rest.indexOf('/')
        const id = slash === -1 ? rest : rest.slice(0, slash)
        const path = slash === -1 ? '/' : rest.slice(slash)
        const [p] = await sql`select graph from pipelines where id = ${id}`
        const trigger = p && parse<Graph>(p.graph).steps.find(isTrigger)
        if (!trigger || trigger.kind !== 'webhook' || (trigger.config.path || '/') !== path) return err(404, 'No webhook here')
        const body = await readJson(req)
        if (body instanceof Response) return body
        const r = await createRun(sql, { pipelineId: id, trigger: 'webhook', payload: body, idempotencyKey: req.headers.get('idempotency-key') })
        return r.ok ? Response.json({ runId: r.runId, duplicate: !!r.duplicate }, { status: 202 }) : err(r.status, r.error)
      },
    },
  }
}

