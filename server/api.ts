import { SPECS } from '../src/lib/catalog'
import { connectError, isTrigger, topoOrder } from '../src/lib/dag'
import type { Pipeline, Step } from '../src/lib/types'
import { json, parse, type Sql } from './db'
import { createRun, type Graph } from './runs'

// One account until sign-in exists
export const DEV_ACCOUNT = 'acct_dev'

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

async function ensureAccount(sql: Sql) {
  await sql`insert into accounts (id) values (${DEV_ACCOUNT}) on conflict do nothing`
}

const pipelineOut = (r: Record<string, unknown>) => {
  const g = parse<Graph>(r.graph)
  return { id: r.id, name: r.name, enabled: r.enabled, version: r.version, steps: g.steps, edges: g.edges, createdAt: r.created_at, updatedAt: r.updated_at }
}

export function apiRoutes(sql: Sql, opts: { token?: string } = {}) {
  const authed = (h: (req: Bun.BunRequest<any>) => Promise<Response>) => async (req: Bun.BunRequest<any>) => {
    if (opts.token && req.headers.get('authorization') !== `Bearer ${opts.token}`) return err(401, 'Missing or wrong API token')
    try {
      return await h(req)
    } catch (e) {
      console.error(e)
      return err(500, 'Internal error')
    }
  }

  return {
    '/api/health': { GET: async () => Response.json({ ok: true, db: (await sql`select 1 as ok`)[0].ok === 1 }) },

    '/api/pipelines': {
      GET: authed(async () => {
        const rows = await sql`select * from pipelines where account_id = ${DEV_ACCOUNT} order by created_at desc`
        return Response.json(rows.map(pipelineOut))
      }),
    },

    '/api/pipelines/:id': {
      GET: authed(async (req) => {
        const [r] = await sql`select * from pipelines where id = ${req.params.id} and account_id = ${DEV_ACCOUNT}`
        return r ? Response.json(pipelineOut(r)) : err(404, 'Pipeline not found')
      }),
      // Create or replace. Each save is a new version; runs keep the graph they started with
      PUT: authed(async (req) => {
        const body = await readJson(req)
        if (body instanceof Response) return body
        const b = body as { name?: string; enabled?: boolean; steps?: unknown; edges?: unknown }
        await ensureAccount(sql)
        return sql.begin(async (tx) => {
          const [acct] = await tx`select max_pipelines, max_steps from accounts where id = ${DEV_ACCOUNT} for update`
          const graph = { steps: b.steps, edges: b.edges }
          const why = checkGraph(graph, acct.max_steps)
          if (why) return err(422, why)
          const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : 'Untitled pipeline'
          const [existing] = await tx`select id from pipelines where id = ${req.params.id}`
          if (existing) {
            const [r] = await tx`
              update pipelines set name = ${name}, enabled = ${b.enabled !== false}, graph = ${json(graph)}::text::jsonb, version = version + 1, updated_at = now()
              where id = ${req.params.id} and account_id = ${DEV_ACCOUNT} returning *`
            return r ? Response.json(pipelineOut(r)) : err(404, 'Pipeline not found')
          }
          const [{ n }] = await tx`select count(*)::int as n from pipelines where account_id = ${DEV_ACCOUNT}`
          if (n >= acct.max_pipelines) return err(402, `The plan allows ${acct.max_pipelines} pipelines`)
          const [r] = await tx`
            insert into pipelines (id, account_id, name, enabled, graph) values (${req.params.id}, ${DEV_ACCOUNT}, ${name}, ${b.enabled !== false}, ${json(graph)}::text::jsonb)
            returning *`
          return Response.json(pipelineOut(r), { status: 201 })
        })
      }),
      DELETE: authed(async (req) => {
        const rows = await sql`delete from pipelines where id = ${req.params.id} and account_id = ${DEV_ACCOUNT} returning id`
        return rows.length ? new Response(null, { status: 204 }) : err(404, 'Pipeline not found')
      }),
    },

    '/api/pipelines/:id/runs': {
      POST: authed(async (req) => {
        const body = await readJson(req)
        if (body instanceof Response) return body
        const r = await createRun(sql, { pipelineId: req.params.id, trigger: 'manual', payload: body, idempotencyKey: req.headers.get('idempotency-key') })
        return r.ok ? Response.json({ runId: r.runId, duplicate: !!r.duplicate }, { status: r.duplicate ? 200 : 202 }) : err(r.status, r.error)
      }),
    },

    '/api/runs': {
      GET: authed(async (req) => {
        const pipeline = new URL(req.url).searchParams.get('pipeline')
        const rows = pipeline
          ? await sql`select r.id, r.pipeline_id, p.name, r.trigger, r.status, r.created_at, r.finished_at from runs r join pipelines p on p.id = r.pipeline_id
                      where r.account_id = ${DEV_ACCOUNT} and r.pipeline_id = ${pipeline} order by r.created_at desc limit 100`
          : await sql`select r.id, r.pipeline_id, p.name, r.trigger, r.status, r.created_at, r.finished_at from runs r join pipelines p on p.id = r.pipeline_id
                      where r.account_id = ${DEV_ACCOUNT} order by r.created_at desc limit 100`
        return Response.json(rows)
      }),
    },

    '/api/runs/:id': {
      GET: authed(async (req) => {
        const [run] = await sql`select * from runs where id = ${req.params.id} and account_id = ${DEV_ACCOUNT}`
        if (!run) return err(404, 'Run not found')
        const steps = await sql`select step_id, status, attempts, started_at, finished_at, output from step_runs where run_id = ${run.id}`
        const logs = await sql`select step_id, at, level, text from logs where run_id = ${run.id} order by id`
        return Response.json({ ...run, graph: parse(run.graph), payload: parse(run.payload), steps: steps.map((s: Record<string, unknown>) => ({ ...s, output: parse(s.output) })), logs })
      }),
    },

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

