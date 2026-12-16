import { useSyncExternalStore } from 'react'
import { SPECS } from './catalog'
import { simulate } from './engine'
import { can, denied, type Permission, type Role } from './roles'
import type { Pipeline, Plan, Run, Step, StepKind } from './types'

export const FREE_PLAN: Plan = {
  name: 'Free',
  limits: { pipelines: 5, runsPerMonth: 1000, stepsPerPipeline: 12, logRetentionDays: 7 },
}

interface State {
  pipelines: Pipeline[]
  runs: Run[]
}

const KEY = 'hooky:v1'
const listeners = new Set<() => void>()

export const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

export function makeStep(kind: StepKind, x: number, y: number, name?: string): Step {
  const spec = SPECS[kind]
  return { id: uid('st'), kind, name: name ?? spec.label, config: { ...spec.defaults }, x, y }
}

function seed(): State {
  const now = Date.now()
  const hour = 3_600_000
  const orders: Pipeline = (() => {
    const t = makeStep('webhook', 40, 200, 'Order created')
    t.config.path = '/hooks/orders'
    const slack = makeStep('slack', 300, 90, 'Notify #orders')
    slack.config.channel = '#orders'
    slack.config.text = 'New order {{trigger.id}} for {{trigger.total}}'
    const crm = makeStep('http', 300, 310, 'Upsert customer')
    crm.config.url = 'https://crm.example.com/v2/customers'
    const mail = makeStep('email', 560, 200, 'Send receipt')
    mail.config.to = '{{trigger.email}}'
    mail.config.subject = 'Your order {{trigger.id}}'
    return {
      id: 'pl_orders',
      name: 'Order to Slack and CRM',
      enabled: true,
      steps: [t, slack, crm, mail],
      edges: [
        { id: uid('ed'), from: t.id, to: slack.id },
        { id: uid('ed'), from: t.id, to: crm.id },
        { id: uid('ed'), from: slack.id, to: mail.id },
        { id: uid('ed'), from: crm.id, to: mail.id },
      ],
      createdAt: now - 9 * 24 * hour,
      updatedAt: now - 2 * hour,
    }
  })()
  const digest: Pipeline = (() => {
    const t = makeStep('cron', 40, 200, 'Weekdays at 9:00')
    const get = makeStep('http', 300, 200, 'Fetch status')
    get.config.method = 'GET'
    get.config.url = 'https://status.example.com/api/summary'
    const discord = makeStep('discord', 560, 90, 'Post to Discord')
    const tg = makeStep('telegram', 560, 310, 'Post to Telegram')
    return {
      id: 'pl_digest',
      name: 'Daily status digest',
      enabled: true,
      steps: [t, get, discord, tg],
      edges: [
        { id: uid('ed'), from: t.id, to: get.id },
        { id: uid('ed'), from: get.id, to: discord.id },
        { id: uid('ed'), from: get.id, to: tg.id },
      ],
      createdAt: now - 20 * 24 * hour,
      updatedAt: now - 30 * hour,
    }
  })()
  const feed: Pipeline = (() => {
    const t = makeStep('rss', 40, 200, 'Changelog feed')
    const out = makeStep('webhook_out', 300, 200, 'Forward to docs site')
    out.config.url = 'https://docs.example.com/hooks/rebuild'
    return {
      id: 'pl_feed',
      name: 'Changelog to docs rebuild',
      enabled: false,
      steps: [t, out],
      edges: [{ id: uid('ed'), from: t.id, to: out.id }],
      createdAt: now - 4 * 24 * hour,
      updatedAt: now - 4 * 24 * hour,
    }
  })()

  const runs: Run[] = []
  let n = 1
  for (let i = 0; i < 14; i++) {
    const p = i % 3 === 2 ? digest : orders
    let source = p
    // One historic outage, so the failure view has something to show
    if (i === 4) source = { ...p, steps: p.steps.map((s) => (s.kind === 'http' ? { ...s, config: { ...s.config, url: s.config.url + '?fail' } } : s)) }
    const run = simulate(source, { seed: 1000 + i, now: now - (i + 1) * 2.6 * hour, id: `run_${(9000 - n++).toString(36)}` })
    runs.push({ ...run, pipelineName: p.name })
  }
  return { pipelines: [orders, digest, feed], runs }
}

function load(): State {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as State
  } catch {}
  return seed()
}

let state: State = load()

function commit(next: State) {
  state = next
  localStorage.setItem(KEY, JSON.stringify(state))
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state))

export const getState = () => state

// The signed-in member's role. The store refuses what the role cannot do, as the API does
let role: Role | null = null
const roleListeners = new Set<() => void>()
export function setRole(next: Role | null) {
  role = next
  roleListeners.forEach((l) => l())
}
export const allowed = (p: Permission) => can(role, p)
export const useCan = (p: Permission) =>
  useSyncExternalStore(
    (l) => {
      roleListeners.add(l)
      return () => roleListeners.delete(l)
    },
    () => can(role, p),
  )

export const actions = {
  createPipeline(): string | null {
    if (!allowed('edit_pipelines')) return null
    if (state.pipelines.length >= FREE_PLAN.limits.pipelines) return null
    const t = makeStep('webhook', 80, 200)
    const p: Pipeline = {
      id: uid('pl'),
      name: 'Untitled pipeline',
      enabled: true,
      steps: [t],
      edges: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    commit({ ...state, pipelines: [p, ...state.pipelines] })
    return p.id
  },
  updatePipeline(id: string, fn: (p: Pipeline) => Pipeline) {
    if (!allowed('edit_pipelines')) return
    commit({ ...state, pipelines: state.pipelines.map((p) => (p.id === id ? { ...fn(p), updatedAt: Date.now() } : p)) })
  },
  deletePipeline(id: string) {
    if (!allowed('edit_pipelines')) return
    commit({ pipelines: state.pipelines.filter((p) => p.id !== id), runs: state.runs.filter((r) => r.pipelineId !== id) })
  },
  /** Starts a run and returns its id, or an error message. */
  runPipeline(id: string): { runId: string } | { error: string } {
    const p = state.pipelines.find((x) => x.id === id)
    if (!p) return { error: 'Pipeline not found.' }
    if (!allowed('run_pipelines')) return { error: denied('run_pipelines') }
    if (runsThisMonth() >= FREE_PLAN.limits.runsPerMonth) return { error: 'You used all runs in the free plan this month.' }
    const run = simulate(p, { seed: (Math.random() * 2 ** 31) | 0, now: Date.now(), id: uid('run') })
    commit({ ...state, runs: [run, ...state.runs] })
    return { runId: run.id }
  },
  reset() {
    if (!allowed('manage_billing')) return
    commit(seed())
  },
}

export function runsThisMonth(s: State = state) {
  const start = new Date()
  start.setDate(1)
  start.setHours(0, 0, 0, 0)
  return s.runs.filter((r) => r.startedAt >= start.getTime()).length
}

/** A run is live until its simulated duration has passed. */
export const isLive = (r: Run, now = Date.now()) => now - r.startedAt < r.duration
