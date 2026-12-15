import { describe, expect, test } from 'bun:test'
import { connectError, topoOrder, validate } from './dag'
import { simulate } from './engine'
import type { Pipeline, Step } from './types'

const step = (id: string, kind: Step['kind'], config: Record<string, string> = {}): Step => ({ id, kind, name: id, config, x: 0, y: 0 })

// t -> a, t -> b, a -> j, b -> j
const diamond = (over: Partial<Record<string, Record<string, string>>> = {}): Pipeline => ({
  id: 'p',
  name: 'p',
  enabled: true,
  steps: [step('t', 'webhook'), step('a', 'slack', over.a), step('b', 'http', over.b ?? { url: 'https://ok.example.com' }), step('j', 'email', over.j)],
  edges: [
    { id: '1', from: 't', to: 'a' },
    { id: '2', from: 't', to: 'b' },
    { id: '3', from: 'a', to: 'j' },
    { id: '4', from: 'b', to: 'j' },
  ],
  createdAt: 0,
  updatedAt: 0,
})

describe('connectError', () => {
  test('rejects loops, self edges, duplicates and edges into a trigger', () => {
    const p = diamond()
    expect(connectError(p, 'j', 't')).toContain('trigger')
    expect(connectError(p, 'j', 'a')).toContain('loop')
    expect(connectError(p, 'a', 'a')).toContain('itself')
    expect(connectError(p, 't', 'a')).toContain('already')
    expect(connectError(p, 'a', 'b')).toBeNull()
  })
})

describe('topoOrder', () => {
  test('puts parents before children', () => {
    const order = topoOrder(diamond().steps, diamond().edges)
    expect(order[0]).toBe('t')
    expect(order.at(-1)).toBe('j')
  })
  test('throws on a cycle', () => {
    const p = diamond()
    expect(() => topoOrder(p.steps, [...p.edges, { id: 'x', from: 'j', to: 'a' }])).toThrow()
  })
})

describe('validate', () => {
  test('flags steps that the trigger cannot reach', () => {
    const p = diamond()
    p.steps.push(step('lonely', 'discord'))
    expect(validate(p).map((i) => i.stepId)).toEqual(['lonely'])
  })
})

describe('simulate', () => {
  test('runs siblings in parallel and joins after both', () => {
    const run = simulate(diamond(), { seed: 7, now: 0 })
    const by = Object.fromEntries(run.steps.map((s) => [s.stepId, s]))
    const t = by.t!, a = by.a!, b = by.b!, j = by.j!
    expect(a.start!).toBeGreaterThanOrEqual(t.end!)
    expect(b.start!).toBeGreaterThanOrEqual(t.end!)
    // Overlap: both branches are in flight at the same time
    expect(Math.max(a.start!, b.start!)).toBeLessThan(Math.min(a.end!, b.end!))
    expect(j.start!).toBeGreaterThanOrEqual(Math.max(a.end!, b.end!))
    expect(run.outcome).toBe('success')
    expect(run.duration).toBe(j.end!)
  })
  test('retries, then fails, and skips what depends on the failure', () => {
    const run = simulate(diamond({ b: { url: 'https://api.example.com/fail' } }), { seed: 1, now: 0 })
    const by = Object.fromEntries(run.steps.map((s) => [s.stepId, s]))
    expect(by.b!.status).toBe('failed')
    expect(by.b!.attempts).toBe(3)
    expect(by.a!.status).toBe('success')
    expect(by.j!.status).toBe('skipped')
    expect(run.outcome).toBe('failed')
  })
  test('is deterministic for a seed', () => {
    expect(simulate(diamond(), { seed: 42, now: 0 })).toEqual(simulate(diamond(), { seed: 42, now: 0 }))
  })
})
