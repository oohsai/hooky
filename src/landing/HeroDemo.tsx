import { Bar, Check, Stage, States, Window, type Act } from '../kit'
import { Glyph, KIND_ICON } from '../app/ui'
import type { StepKind } from '../lib/types'
import './hero.css'

// A system story, no cursor: an order webhook arrives, the two branches run
// side by side, the join waits for both, and the run card records the timing.
// The next event is the visible cause of the loop's reset.

type Phase = 'idle' | 'running' | 'done'
type Id = 't' | 's' | 'h' | 'e'
type S = {
  phase: Record<Id, Phase>
  status: 'running' | 'done'
  /** Bars drawn in the run card, by step */
  bars: Record<Id, boolean>
  event: boolean
}

const NODES: { id: Id; kind: StepKind; name: string; short: string; meta?: string; bar: number }[] = [
  { id: 't', kind: 'webhook', name: 'Order created', short: 'New order', meta: 'POST /hooks/orders', bar: 0 },
  { id: 's', kind: 'slack', name: 'Notify #orders', short: '#orders', bar: 52 },
  { id: 'h', kind: 'http', name: 'Upsert customer', short: 'CRM', bar: 64 },
  { id: 'e', kind: 'email', name: 'Send receipt', short: 'Receipt', bar: 46 },
]
const EDGES: [Id, Id][] = [['t', 's'], ['t', 'h'], ['s', 'e'], ['h', 'e']]

// Story timing in ms, and where each step sits on the run card's track (percent)
const SPAN: Record<Id, { left: number; width: number; ms: number }> = {
  t: { left: 0, width: 8, ms: 350 },
  s: { left: 9, width: 34, ms: 1000 },
  h: { left: 9, width: 58, ms: 1700 },
  e: { left: 69, width: 31, ms: 950 },
}

type Pos = { x: number; y: number }
const LAYOUT: Record<'wide' | 'compact', { w: number; h: number; at: Record<Id, Pos>; vertical: boolean }> = {
  wide: { w: 208, h: 60, vertical: false, at: { t: { x: 32, y: 40 }, s: { x: 280, y: 40 }, h: { x: 280, y: 196 }, e: { x: 528, y: 118 } } },
  compact: { w: 150, h: 48, vertical: true, at: { t: { x: 94, y: 16 }, s: { x: 16, y: 84 }, h: { x: 172, y: 84 }, e: { x: 94, y: 152 } } },
}

const all = (p: Phase): Record<Id, Phase> => ({ t: p, s: p, h: p, e: p })
const bars = (on: boolean): Record<Id, boolean> => ({ t: on, s: on, h: on, e: on })

// The loop's first frame is its last: the previous run's result, until the next event clears it
const initial: S = { phase: all('done'), status: 'done', bars: bars(true), event: false }
const POSTER = initial

async function step(a: Act<S>, id: Id) {
  await a.set((s) => ({ phase: { ...s.phase, [id]: 'running' }, bars: { ...s.bars, [id]: true } }))
}
const finish = (a: Act<S>, id: Id) => a.set((s) => ({ phase: { ...s.phase, [id]: 'done' } }))

async function script(a: Act<S>) {
  await a.wait(900)
  // The event arrives: the previous run's marks clear because a new run starts
  await a.set({ event: true, status: 'running', phase: all('idle'), bars: bars(false) })
  await a.wait(500)
  await step(a, 't')
  await a.wait(SPAN.t.ms)
  await a.set({ event: false })
  await finish(a, 't')
  await a.wait(150)
  // Both branches start together
  await step(a, 's')
  await step(a, 'h')
  await a.wait(SPAN.s.ms)
  await finish(a, 's')
  await a.wait(SPAN.h.ms - SPAN.s.ms)
  await finish(a, 'h')
  await a.wait(150)
  // The join runs once both parents are done
  await step(a, 'e')
  await a.wait(SPAN.e.ms)
  await finish(a, 'e')
  await a.set({ status: 'done' })
  await a.mark('payoff')
  await a.wait(3200)
}

function edgePath(from: Pos, to: Pos, w: number, h: number, vertical: boolean) {
  if (vertical) {
    const a = { x: from.x + w / 2, y: from.y + h }
    const b = { x: to.x + w / 2, y: to.y }
    const dy = (b.y - a.y) / 2
    return `M ${a.x} ${a.y} C ${a.x} ${a.y + dy}, ${b.x} ${b.y - dy}, ${b.x} ${b.y}`
  }
  const a = { x: from.x + w, y: from.y + h / 2 }
  const b = { x: to.x, y: to.y + h / 2 }
  const dx = (b.x - a.x) / 2
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`
}

export function HeroDemo() {
  return (
    <Stage
      width={960}
      height={400}
      compact={{ below: 700, width: 358, height: 340 }}
      initial={initial}
      poster={POSTER}
      script={script}
      fidelity="standard"
      className="hk-hero look-hooky"
    >
      {(s, _rect, layout) => {
        const L = LAYOUT[layout]
        return (
          <>
            <Window
              title="Order to Slack and CRM"
              className="hk-hero__window"
            >
              <div className="hk-hero__canvas">
                <svg className="hk-hero__edges" width="100%" height="100%">
                  {EDGES.map(([f, t]) => {
                    const state = s.phase[f] === 'done' && s.phase[t] === 'running' ? 'flow' : s.phase[f] === 'done' && s.phase[t] === 'done' ? 'done' : undefined
                    return <path key={f + t} d={edgePath(L.at[f], L.at[t], L.w, L.h, L.vertical)} data-state={state} />
                  })}
                </svg>
                {NODES.map((n) => (
                  <div
                    key={n.id}
                    className="hk-hero__node"
                    data-phase={s.phase[n.id]}
                    data-pulse={n.id === 't' && s.event ? true : undefined}
                    style={{ left: L.at[n.id].x, top: L.at[n.id].y, width: L.w, height: L.h }}
                  >
                    <span className="hk-hero__tile" data-kind={n.kind}>
                      <Glyph icon={KIND_ICON[n.kind]} size={layout === 'compact' ? 14 : 16} />
                    </span>
                    <span className="hk-hero__text">
                      <span className="hk-hero__name">{layout === 'compact' ? n.short : n.name}</span>
                      {layout === 'compact' ? null : n.meta ? <span className="hk-hero__meta">{n.meta}</span> : <Bar w={n.bar + 30} h={5} tone={3} />}
                    </span>
                    <Check className="hk-hero__check" on={s.phase[n.id] === 'done'} pending={s.phase[n.id] === 'running'} size={layout === 'compact' ? 14 : 16} />
                  </div>
                ))}
              </div>
            </Window>

            <div className="hk-hero__card">
              <div className="hk-hero__card-head">
                <span className="hk-hero__card-title">Latest run</span>
                <States
                  align="end"
                  value={s.status}
                  states={{
                    running: (
                      <span className="hk-hero__pill" data-tone="accent">
                        Running
                      </span>
                    ),
                    done: (
                      <span className="hk-hero__pill" data-tone="success">
                        Succeeded · 1.42 s
                      </span>
                    ),
                  }}
                />
              </div>
              {NODES.map((n) => (
                <div key={n.id} className="hk-hero__row">
                  <span className="hk-hero__row-icon">
                    <Glyph icon={KIND_ICON[n.kind]} size={14} />
                  </span>
                  <span className="hk-hero__track">
                    <span
                      className="hk-hero__bar"
                      data-on={s.bars[n.id] || undefined}
                      data-phase={s.phase[n.id]}
                      style={{ left: `${SPAN[n.id].left}%`, width: `${SPAN[n.id].width}%`, transitionDuration: s.bars[n.id] && s.status === 'running' ? `${SPAN[n.id].ms}ms` : undefined }}
                    />
                  </span>
                </div>
              ))}
            </div>
          </>
        )
      }}
    </Stage>
  )
}
