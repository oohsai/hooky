// The worker: claims queued steps from Postgres, runs them, and queues the
// steps that become ready. Delivery is at least once: a step whose worker
// dies is claimed again when its lease runs out.

import { isTrigger, parentsOf, reaches } from '../src/lib/dag'
import { MAX_ATTEMPTS } from '../src/lib/engine'
import { execute, type ActionEnv, type Context, type Outcome } from './actions'
import { matches, parseCron } from './cron'
import { connect, json, parse, type Sql } from './db'
import { migrate } from './migrate'
import { createRun, type Graph } from './runs'

export interface WorkerOptions {
  env: ActionEnv
  /** Delay before attempt 2, 3, … in ms */
  backoff?: number[]
  leaseMs?: number
}

const DEFAULT_BACKOFF = [2_000, 10_000]

interface Claimed {
  run_id: string
  step_id: string
  attempts: number
}

export async function claim(sql: Sql, leaseMs = 60_000): Promise<Claimed | null> {
  const [row] = await sql`
    with next as (
      select run_id, step_id from step_runs
      where status = 'queued' and available_at <= now()
      order by available_at
      for update skip locked
      limit 1
    )
    update step_runs s
    set status = 'running', attempts = s.attempts + 1, started_at = coalesce(s.started_at, now()),
        locked_until = now() + ${leaseMs} * interval '1 millisecond'
    from next
    where s.run_id = next.run_id and s.step_id = next.step_id
    returning s.run_id, s.step_id, s.attempts`
  return (row as Claimed) ?? null
}

/** Puts steps whose worker stopped holding the lease back on the queue. */
export async function reclaimStale(sql: Sql) {
  const rows = await sql`
    update step_runs set status = 'queued', locked_until = null, available_at = now()
    where status = 'running' and locked_until < now()
    returning run_id, step_id`
  for (const r of rows) await sql`insert into logs (run_id, step_id, level, text) values (${r.run_id}, ${r.step_id}, 'warn', 'Worker lease expired, queued again')`
  return rows.length
}

async function context(sql: Sql, runId: string): Promise<{ graph: Graph; ctx: Context }> {
  const [run] = await sql`select graph, payload from runs where id = ${runId}`
  const done = await sql`select step_id, output from step_runs where run_id = ${runId} and status = 'success'`
  const steps: Record<string, unknown> = {}
  for (const d of done) steps[d.step_id] = parse(d.output)
  return { graph: parse<Graph>(run.graph), ctx: { trigger: parse(run.payload), steps } }
}

async function complete(sql: Sql, c: Claimed, graph: Graph, result: Outcome, backoff: number[]) {
  await sql.begin(async (tx) => {
    // One completion at a time for each run, so two parents finishing together
    // cannot both miss that their join is ready
    await tx`select id from runs where id = ${c.run_id} for update`
    const prefix = `Attempt ${c.attempts}: `
    for (const l of result.logs) await tx`insert into logs (run_id, step_id, level, text) values (${c.run_id}, ${c.step_id}, ${l.level}, ${prefix + l.text})`

    // Each update also checks the claim, so a result from a worker whose lease expired is dropped
    if (result.ok) {
      const owned = await tx`
        update step_runs set status = 'success', output = ${json(result.output)}::text::jsonb, finished_at = now(), locked_until = null
        where run_id = ${c.run_id} and step_id = ${c.step_id} and status = 'running' and attempts = ${c.attempts}
        returning step_id`
      if (!owned.length) return
      for (const child of graph.edges.filter((e) => e.from === c.step_id).map((e) => e.to)) {
        const parents = parentsOf(graph.edges, child)
        const states = await tx`select status from step_runs where run_id = ${c.run_id} and step_id in ${tx(parents)}`
        if (states.length === parents.length && states.every((s: { status: string }) => s.status === 'success')) {
          await tx`update step_runs set status = 'queued', available_at = now() where run_id = ${c.run_id} and step_id = ${child} and status = 'pending'`
        }
      }
    } else if (result.retryable && c.attempts < MAX_ATTEMPTS) {
      const wait = backoff[c.attempts - 1] ?? backoff.at(-1) ?? 0
      const owned = await tx`
        update step_runs set status = 'queued', locked_until = null, available_at = now() + ${wait} * interval '1 millisecond'
        where run_id = ${c.run_id} and step_id = ${c.step_id} and status = 'running' and attempts = ${c.attempts}
        returning step_id`
      if (!owned.length) return
      await tx`insert into logs (run_id, step_id, level, text) values (${c.run_id}, ${c.step_id}, 'info', ${`Retrying in ${wait} ms`})`
    } else {
      const owned = await tx`
        update step_runs set status = 'failed', output = ${json(result.output ?? { error: result.error })}::text::jsonb, finished_at = now(), locked_until = null
        where run_id = ${c.run_id} and step_id = ${c.step_id} and status = 'running' and attempts = ${c.attempts}
        returning step_id`
      if (!owned.length) return
      if (result.retryable) await tx`insert into logs (run_id, step_id, level, text) values (${c.run_id}, ${c.step_id}, 'error', ${`Gave up after ${MAX_ATTEMPTS} attempts`})`
      // Every descendant needs this step, so none of them can run
      const below = graph.steps.filter((s) => s.id !== c.step_id && reaches(graph.edges, c.step_id, s.id)).map((s) => s.id)
      if (below.length) await tx`update step_runs set status = 'skipped' where run_id = ${c.run_id} and step_id in ${tx(below)} and status = 'pending'`
    }

    const [{ open, failed }] = await tx`
      select count(*) filter (where status in ('pending', 'queued', 'running'))::int as open,
             count(*) filter (where status = 'failed')::int as failed
      from step_runs where run_id = ${c.run_id}`
    if (open === 0) await tx`update runs set status = ${failed > 0 ? 'failed' : 'success'}, finished_at = now() where id = ${c.run_id} and status = 'running'`
  })
}

/** Claims and runs one step. Returns false when the queue had nothing ready. */
export async function processOne(sql: Sql, opts: WorkerOptions): Promise<boolean> {
  const c = await claim(sql, opts.leaseMs)
  if (!c) return false
  const { graph, ctx } = await context(sql, c.run_id)
  const step = graph.steps.find((s) => s.id === c.step_id)
  let result: Outcome
  if (!step) result = { ok: false, retryable: false, error: 'Step is missing from the run graph', logs: [{ level: 'error', text: 'Step is missing from the run graph' }] }
  else if (isTrigger(step)) result = { ok: true, retryable: false, output: ctx.trigger, logs: [] }
  else result = await execute(step, ctx, opts.env)
  await complete(sql, c, graph, result, opts.backoff ?? DEFAULT_BACKOFF)
  return true
}

/** Starts a run for each cron trigger due this minute. Safe to call from many workers. */
export async function fireCron(sql: Sql, now = new Date()) {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000)
  const rows = await sql`select id, graph from pipelines where enabled and graph -> 'steps' @> '[{"kind": "cron"}]'::jsonb`
  let fired = 0
  for (const p of rows) {
    const trigger = parse<Graph>(p.graph).steps.find((s) => s.kind === 'cron')
    if (!trigger) continue
    try {
      if (!matches(parseCron(trigger.config.expr ?? ''), minute, trigger.config.tz || 'UTC')) continue
    } catch {
      continue
    }
    const [tick] = await sql`insert into cron_ticks (pipeline_id, tick) values (${p.id}, ${minute}) on conflict do nothing returning tick`
    if (!tick) continue
    const r = await createRun(sql, { pipelineId: p.id, trigger: 'cron', payload: { scheduledFor: minute.toISOString() } })
    if (r.ok) fired++
  }
  return fired
}

/** Deletes runs older than each account's log retention. */
export async function pruneRuns(sql: Sql) {
  const rows = await sql`
    delete from runs r using accounts a
    where a.id = r.account_id and r.finished_at < now() - a.log_retention_days * interval '1 day'
    returning r.id`
  await sql`delete from cron_ticks where tick < now() - interval '1 day'`
  return rows.length
}

export async function runWorker(sql: Sql, opts: WorkerOptions & { signal?: AbortSignal }) {
  let lastMaintenance = 0
  let lastCron = 0
  while (!opts.signal?.aborted) {
    const now = Date.now()
    if (now - lastCron > 15_000) {
      lastCron = now
      await fireCron(sql).catch((e) => console.error('cron', e))
    }
    if (now - lastMaintenance > 30_000) {
      lastMaintenance = now
      await reclaimStale(sql).catch((e) => console.error('reclaim', e))
      if (new Date().getMinutes() === 0) await pruneRuns(sql).catch((e) => console.error('prune', e))
    }
    const worked = await processOne(sql, opts).catch((e) => {
      console.error('step', e)
      return false
    })
    if (!worked) await Bun.sleep(250)
  }
}

if (import.meta.main) {
  const sql = connect()
  await migrate(sql)
  const ctrl = new AbortController()
  process.on('SIGINT', () => ctrl.abort())
  process.on('SIGTERM', () => ctrl.abort())
  const env = process.env
  console.log('Hooky worker started')
  await runWorker(sql, {
    signal: ctrl.signal,
    env: { SLACK_WEBHOOK_URL: env.SLACK_WEBHOOK_URL, TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN, RESEND_API_KEY: env.RESEND_API_KEY, EMAIL_FROM: env.EMAIL_FROM },
  })
  await sql.close()
}
