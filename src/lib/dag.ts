import { SPECS } from './catalog'
import type { Edge, Pipeline, Step } from './types'

export const isTrigger = (s: Step) => SPECS[s.kind].role === 'trigger'

function children(edges: Edge[]) {
  const out = new Map<string, string[]>()
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to])
  return out
}

export function reaches(edges: Edge[], from: string, to: string): boolean {
  const next = children(edges)
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const id = stack.pop()!
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(next.get(id) ?? []))
  }
  return false
}

/** Why the edge from → to is not allowed, or null when it is. */
export function connectError(p: Pipeline, from: string, to: string): string | null {
  if (from === to) return 'A step cannot connect to itself.'
  const target = p.steps.find((s) => s.id === to)
  if (!target) return 'That step does not exist.'
  if (isTrigger(target)) return 'A trigger starts the pipeline, so nothing can point into it.'
  if (p.edges.some((e) => e.from === from && e.to === to)) return 'These steps are already connected.'
  if (reaches(p.edges, to, from)) return 'That connection makes a loop. Pipelines must be acyclic.'
  return null
}

/** Kahn's algorithm. Throws if the graph has a cycle. */
export function topoOrder(steps: Step[], edges: Edge[]): string[] {
  const indegree = new Map(steps.map((s) => [s.id, 0]))
  for (const e of edges) indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1)
  const next = children(edges)
  const queue = steps.filter((s) => indegree.get(s.id) === 0).map((s) => s.id)
  const order: string[] = []
  while (queue.length) {
    const id = queue.shift()!
    order.push(id)
    for (const c of next.get(id) ?? []) {
      const d = indegree.get(c)! - 1
      indegree.set(c, d)
      if (d === 0) queue.push(c)
    }
  }
  if (order.length !== steps.length) throw new Error('Pipeline has a cycle')
  return order
}

export function parentsOf(edges: Edge[], id: string) {
  return edges.filter((e) => e.to === id).map((e) => e.from)
}

export interface Issue {
  stepId?: string
  text: string
}

export function validate(p: Pipeline): Issue[] {
  const issues: Issue[] = []
  const triggers = p.steps.filter(isTrigger)
  if (triggers.length === 0) issues.push({ text: 'Add a trigger to start the pipeline.' })
  if (triggers.length > 1) issues.push({ text: 'Use one trigger for each pipeline.' })
  if (!p.steps.some((s) => !isTrigger(s))) issues.push({ text: 'Add at least one action.' })
  const root = triggers[0]
  for (const s of p.steps) {
    if (isTrigger(s) || !root) continue
    if (!reaches(p.edges, root.id, s.id)) issues.push({ stepId: s.id, text: `${s.name} is not connected to the trigger.` })
  }
  return issues
}
