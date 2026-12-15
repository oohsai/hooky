// Simulated run engine. It schedules the DAG the way the real worker will
// (a step starts when all its parents succeed, siblings run in parallel),
// but the timings and responses are generated, so the UI works without a backend.

import { SPECS } from './catalog'
import { isTrigger, parentsOf, reaches, topoOrder } from './dag'
import type { LogLine, Pipeline, Run, StepRun, TriggerKind } from './types'

export const MAX_ATTEMPTS = 3
const BACKOFF = [0, 400, 1200]

export function rng(seed: number) {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

/** A URL or channel that names a failure fails every attempt, so users can test the failure path. */
const forcedFailure = (config: Record<string, string>) => Object.values(config).some((v) => /\b(fail|500)\b/i.test(v))

const transient = new Set(['http', 'webhook_out', 'discord', 'telegram'])

function describe(kind: string, c: Record<string, string>): string {
  switch (kind) {
    case 'http':
      return `${c.method || 'POST'} ${c.url}`
    case 'webhook_out':
      return `POST ${c.url}`
    case 'slack':
      return `chat.postMessage ${c.channel}`
    case 'discord':
      return 'POST discord webhook'
    case 'telegram':
      return `sendMessage chat=${c.chat}`
    case 'email':
      return `SMTP to ${c.to}`
    default:
      return kind
  }
}

export function simulate(p: Pipeline, opts: { seed: number; now: number; id?: string }): Run {
  const rand = rng(opts.seed)
  const between = ([lo, hi]: [number, number]) => Math.round(lo + rand() * (hi - lo))
  const order = topoOrder(p.steps, p.edges)
  const byId = new Map(p.steps.map((s) => [s.id, s]))
  const root = p.steps.find(isTrigger)
  const done = new Map<string, StepRun>()

  for (const id of order) {
    const step = byId.get(id)!
    const spec = SPECS[step.kind]
    const logs: LogLine[] = []
    const base = { stepId: id, name: step.name, kind: step.kind }

    if (!root || (id !== root.id && !reaches(p.edges, root.id, id))) {
      done.set(id, { ...base, status: 'skipped', start: null, end: null, attempts: 0, logs: [{ at: 0, level: 'warn', text: 'Skipped: not connected to the trigger' }] })
      continue
    }

    const parents = parentsOf(p.edges, id).map((pid) => done.get(pid)!)
    const blocked = parents.find((r) => r.status !== 'success')
    if (blocked) {
      done.set(id, { ...base, status: 'skipped', start: null, end: null, attempts: 0, logs: [{ at: 0, level: 'warn', text: `Skipped: upstream step "${blocked.name}" did not succeed` }] })
      continue
    }

    // Queue pickup delay, then the step itself
    const start = Math.max(0, ...parents.map((r) => r.end!)) + (parents.length ? between([8, 30]) : 0)

    if (spec.role === 'trigger') {
      const end = start + between(spec.latency)
      logs.push({ at: start, level: 'info', text: `Received ${spec.label.toLowerCase()} event` })
      logs.push({ at: end, level: 'info', text: `Payload id=evt_${Math.floor(rand() * 1e6).toString(36)} (1.2 KB)` })
      done.set(id, { ...base, status: 'success', start, end, attempts: 1, logs })
      continue
    }

    const forced = forcedFailure(step.config)
    let t = start
    let attempts = 0
    let ok = false
    logs.push({ at: t, level: 'info', text: describe(step.kind, step.config) })
    while (attempts < MAX_ATTEMPTS && !ok) {
      t += BACKOFF[attempts]!
      attempts++
      const took = between(spec.latency)
      t += took
      const flaky = transient.has(step.kind) && attempts === 1 && rand() < 0.12
      if (forced || flaky) {
        const code = forced ? 500 : 503
        logs.push({ at: t, level: attempts < MAX_ATTEMPTS ? 'warn' : 'error', text: `Attempt ${attempts} failed: HTTP ${code} after ${took} ms` })
        if (attempts < MAX_ATTEMPTS) logs.push({ at: t, level: 'info', text: `Retrying in ${BACKOFF[attempts]} ms` })
      } else {
        ok = true
        logs.push({ at: t, level: 'info', text: `Attempt ${attempts} succeeded: 200 OK in ${took} ms` })
      }
    }
    if (!ok) logs.push({ at: t, level: 'error', text: `Gave up after ${MAX_ATTEMPTS} attempts` })
    done.set(id, { ...base, status: ok ? 'success' : 'failed', start, end: t, attempts, logs })
  }

  const steps = order.map((id) => done.get(id)!)
  const duration = Math.max(0, ...steps.map((s) => s.end ?? 0))
  return {
    id: opts.id ?? `run_${opts.seed.toString(36)}`,
    pipelineId: p.id,
    pipelineName: p.name,
    trigger: (root?.kind ?? 'webhook') as TriggerKind,
    startedAt: opts.now,
    duration,
    outcome: steps.some((s) => s.status === 'failed') ? 'failed' : 'success',
    steps,
  }
}

/** Status of a step at `elapsed` ms into a run that is still playing back. */
export function statusAt(s: StepRun, elapsed: number, runDuration: number): StepRun['status'] | 'queued' | 'running' {
  if (s.start === null) return elapsed >= runDuration ? s.status : 'queued'
  if (elapsed < s.start) return 'queued'
  if (elapsed < s.end!) return 'running'
  return s.status
}
