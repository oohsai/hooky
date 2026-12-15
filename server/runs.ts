import { isTrigger, reaches } from '../src/lib/dag'
import type { Edge, Step, TriggerKind } from '../src/lib/types'
import { json, newId, parse, type Sql } from './db'

export interface Graph {
  steps: Step[]
  edges: Edge[]
}

export type CreateRun =
  | { ok: true; runId: string; duplicate?: boolean }
  | { ok: false; status: number; error: string }

export async function createRun(
  sql: Sql,
  input: { pipelineId: string; accountId?: string; trigger: TriggerKind | 'manual'; payload: unknown; idempotencyKey?: string | null },
): Promise<CreateRun> {
  return sql.begin(async (tx) => {
    // The account row lock makes the quota check and the insert one step, so
    // concurrent requests cannot both take the last run of the month
    const [p] = await tx`
      select p.id, p.account_id, p.enabled, p.graph, p.version, a.runs_per_month
      from pipelines p join accounts a on a.id = p.account_id
      where p.id = ${input.pipelineId}
      for update of a`
    if (!p || (input.accountId && p.account_id !== input.accountId)) return { ok: false, status: 404, error: 'Pipeline not found' }
    if (!p.enabled && input.trigger !== 'manual') return { ok: false, status: 409, error: 'Pipeline is disabled' }

    if (input.idempotencyKey) {
      const [dup] = await tx`select id from runs where pipeline_id = ${p.id} and idempotency_key = ${input.idempotencyKey}`
      if (dup) return { ok: true, runId: dup.id as string, duplicate: true }
    }

    const [{ n }] = await tx`select count(*)::int as n from runs where account_id = ${p.account_id} and created_at >= date_trunc('month', now())`
    if (n >= p.runs_per_month) return { ok: false, status: 429, error: 'The monthly run quota is used up' }

    const graph = parse<Graph>(p.graph)
    const root = graph.steps.find(isTrigger)
    if (!root) return { ok: false, status: 422, error: 'Pipeline has no trigger' }

    const runId = newId('run')
    await tx`
      insert into runs (id, pipeline_id, account_id, pipeline_version, graph, trigger, payload, status, idempotency_key)
      values (${runId}, ${p.id}, ${p.account_id}, ${p.version}, ${json(graph)}::text::jsonb, ${input.trigger === 'manual' ? root.kind : input.trigger},
              ${json(input.payload ?? {})}::text::jsonb, 'running', ${input.idempotencyKey ?? null})`
    for (const s of graph.steps) {
      const status = s.id === root.id ? 'queued' : reaches(graph.edges, root.id, s.id) ? 'pending' : 'skipped'
      await tx`insert into step_runs (run_id, step_id, status) values (${runId}, ${s.id}, ${status})`
    }
    await tx`insert into logs (run_id, step_id, level, text) values (${runId}, ${root.id}, 'info', ${input.trigger === 'manual' ? 'Started by hand' : `Received ${input.trigger} event`})`
    return { ok: true, runId }
  })
}
