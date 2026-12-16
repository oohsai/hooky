import { ChevronLeft, Copy, Lock, Maximize2, Minus, Play, Plus, Trash2, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { ACTIONS, SPECS, TRIGGERS } from '../lib/catalog'
import { connectError, isTrigger, validate } from '../lib/dag'
import { statusAt } from '../lib/engine'
import { ago, duration } from '../lib/format'
import { navigate, useTicker } from '../lib/router'
import { FREE_PLAN, actions, isLive, makeStep, uid, useCan, useStore } from '../lib/store'
import type { Pipeline, Run, Step, StepKind, StepStatus } from '../lib/types'
import { Button, Glyph, KindTile, StatusBadge, StatusIcon, Toggle, toast } from './ui'

const NODE_W = 208
const NODE_H = 68
const PORT_Y = NODE_H / 2

type Sel = { type: 'step'; id: string } | { type: 'edge'; id: string } | null
type View = { x: number; y: number; zoom: number }
type Pt = { x: number; y: number }

function curve(a: Pt, b: Pt) {
  const dx = Math.max(48, Math.abs(b.x - a.x) / 2)
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`
}

function summary(s: Step): string {
  const c = s.config
  switch (s.kind) {
    case 'webhook':
      return `POST ${c.path}`
    case 'cron':
      return `${c.expr} · ${c.tz}`
    case 'email_in':
      return c.address ?? ''
    case 'rss':
    case 'poll':
      return `Every ${c.every} · ${(c.url ?? '').replace(/^https?:\/\//, '')}`
    case 'http':
      return `${c.method} ${(c.url ?? '').replace(/^https?:\/\//, '')}`
    case 'slack':
      return c.channel ?? ''
    case 'email':
      return `To ${c.to}`
    case 'telegram':
      return `Chat ${c.chat}`
    case 'discord':
      return 'Discord webhook'
    case 'webhook_out':
      return (c.url ?? '').replace(/^https?:\/\//, '')
  }
}

const isTyping = () => {
  const el = document.activeElement
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
}

export function Editor({ id }: { id: string }) {
  const pipeline = useStore((s) => s.pipelines.find((p) => p.id === id))
  const runs = useStore((s) => s.runs)
  if (!pipeline) {
    return (
      <div className="page">
        <div className="empty">
          <div className="empty__title">Pipeline not found</div>
          <Button onClick={() => navigate('/app/pipelines')}>Back to pipelines</Button>
        </div>
      </div>
    )
  }
  return <EditorInner p={pipeline} runs={runs.filter((r) => r.pipelineId === id)} />
}

function EditorInner({ p, runs }: { p: Pipeline; runs: Run[] }) {
  const [sel, setSel] = useState<Sel>(null)
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 })
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null)
  const [wire, setWire] = useState<{ from: string; to: Pt; over: string | null } | null>(null)
  const [shownRunId, setShownRunId] = useState<string | null>(null)
  const canvas = useRef<HTMLDivElement>(null)

  const canEdit = useCan('edit_pipelines')
  const canRun = useCan('run_pipelines')
  const update = useCallback((fn: (p: Pipeline) => Pipeline) => actions.updatePipeline(p.id, fn), [p.id])
  const issues = useMemo(() => validate(p), [p])
  const unreachable = new Set(issues.map((i) => i.stepId).filter(Boolean))

  const shownRun = runs.find((r) => r.id === shownRunId) ?? null
  const live = !!shownRun && isLive(shownRun)
  const now = useTicker(live, 50)
  const elapsed = shownRun ? now - shownRun.startedAt : 0
  const stepStatus = (stepId: string): StepStatus | undefined => {
    const sr = shownRun?.steps.find((s) => s.stepId === stepId)
    return sr && shownRun ? statusAt(sr, elapsed, shownRun.duration) : undefined
  }

  const pos = (s: Step): Pt => (drag?.id === s.id ? { x: drag.x, y: drag.y } : { x: s.x, y: s.y })
  const byId = new Map(p.steps.map((s) => [s.id, s]))

  const toWorld = useCallback(
    (clientX: number, clientY: number): Pt => {
      const r = canvas.current!.getBoundingClientRect()
      return { x: (clientX - r.left - view.x) / view.zoom, y: (clientY - r.top - view.y) / view.zoom }
    },
    [view],
  )

  const fit = useCallback(() => {
    const el = canvas.current
    if (!el || p.steps.length === 0) return
    const r = el.getBoundingClientRect()
    const xs = p.steps.map((s) => s.x)
    const ys = p.steps.map((s) => s.y)
    const minX = Math.min(...xs), maxX = Math.max(...xs) + NODE_W
    const minY = Math.min(...ys), maxY = Math.max(...ys) + NODE_H
    const pad = 48
    const zoom = Math.min(1, Math.max(0.4, Math.min((r.width - pad * 2) / (maxX - minX), (r.height - pad * 2) / (maxY - minY))))
    setView({ zoom, x: (r.width - (maxX - minX) * zoom) / 2 - minX * zoom, y: (r.height - (maxY - minY) * zoom) / 2 - minY * zoom })
  }, [p.steps])

  // Fit once, when the editor opens
  const fitted = useRef(false)
  useLayoutEffect(() => {
    if (fitted.current) return
    fitted.current = true
    fit()
  }, [fit])

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const r = canvas.current!.getBoundingClientRect()
    const px = cx ?? r.left + r.width / 2
    const py = cy ?? r.top + r.height / 2
    setView((v) => {
      const zoom = Math.min(2, Math.max(0.3, v.zoom * factor))
      const k = zoom / v.zoom
      return { zoom, x: px - r.left - (px - r.left - v.x) * k, y: py - r.top - (py - r.top - v.y) * k }
    })
  }, [])

  // Trackpad scroll pans, pinch or ctrl+wheel zooms
  useEffect(() => {
    const el = canvas.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY)
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const removeSelection = useCallback(() => {
    if (!sel) return
    if (sel.type === 'edge') update((x) => ({ ...x, edges: x.edges.filter((e) => e.id !== sel.id) }))
    else update((x) => ({ ...x, steps: x.steps.filter((s) => s.id !== sel.id), edges: x.edges.filter((e) => e.from !== sel.id && e.to !== sel.id) }))
    setSel(null)
  }, [sel, update])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping()) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        removeSelection()
      }
      if (e.key === 'Escape') {
        setSel(null)
        setWire(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [removeSelection])

  // One helper for every press-and-move gesture on the canvas
  const track = (onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void) => {
    const up = (e: PointerEvent) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', up)
      onUp(e)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', up)
  }

  const onCanvasDown = (e: RPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.node, .edge-hit, .canvas-tools, .run-bar')) return
    const start = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
    let moved = false
    canvas.current!.dataset.panning = 'true'
    track(
      (m) => {
        if (Math.abs(m.clientX - start.x) + Math.abs(m.clientY - start.y) > 3) moved = true
        setView((v) => ({ ...v, x: start.vx + m.clientX - start.x, y: start.vy + m.clientY - start.y }))
      },
      () => {
        delete canvas.current!.dataset.panning
        if (!moved) setSel(null)
      },
    )
  }

  const onNodeDown = (e: RPointerEvent, s: Step) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.port')) return
    e.stopPropagation()
    setSel({ type: 'step', id: s.id })
    const start = { x: e.clientX, y: e.clientY }
    let last = { x: s.x, y: s.y }
    track(
      (m) => {
        last = { x: Math.round(s.x + (m.clientX - start.x) / view.zoom), y: Math.round(s.y + (m.clientY - start.y) / view.zoom) }
        setDrag({ id: s.id, ...last })
      },
      () => {
        setDrag(null)
        if (last.x !== s.x || last.y !== s.y) update((x) => ({ ...x, steps: x.steps.map((st) => (st.id === s.id ? { ...st, ...last } : st)) }))
      },
    )
  }

  const stepUnder = (clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-step-id]')
    return el?.dataset.stepId ?? null
  }

  const connect = useCallback(
    (from: string, to: string) => {
      const err = connectError(p, from, to)
      if (err) return toast(err, 'danger')
      update((x) => ({ ...x, edges: [...x.edges, { id: uid('ed'), from, to }] }))
    },
    [p, update],
  )

  const onPortDown = (e: RPointerEvent, s: Step) => {
    e.stopPropagation()
    e.preventDefault()
    setWire({ from: s.id, to: toWorld(e.clientX, e.clientY), over: null })
    track(
      (m) => {
        const over = stepUnder(m.clientX, m.clientY)
        setWire({ from: s.id, to: toWorld(m.clientX, m.clientY), over: over && over !== s.id ? over : null })
      },
      (u) => {
        setWire(null)
        const target = stepUnder(u.clientX, u.clientY)
        if (target && target !== s.id) connect(s.id, target)
      },
    )
  }

  const addStep = (kind: StepKind, at?: Pt) => {
    if (SPECS[kind].role === 'trigger' && p.steps.some(isTrigger)) return toast('Use one trigger for each pipeline. Delete the current trigger first.', 'danger')
    if (p.steps.length >= FREE_PLAN.limits.stepsPerPipeline) return toast(`The free plan allows ${FREE_PLAN.limits.stepsPerPipeline} steps in a pipeline.`, 'danger')
    const anchor = sel?.type === 'step' ? byId.get(sel.id) : undefined
    let point = at
    if (!point && anchor) {
      // Right of the selected step, below its other children
      const kids = p.edges.filter((e) => e.from === anchor.id).length
      point = { x: anchor.x + NODE_W + 88, y: anchor.y + kids * (NODE_H + 32) }
    }
    if (!point) {
      const r = canvas.current!.getBoundingClientRect()
      point = toWorld(r.left + r.width / 2 - (NODE_W * view.zoom) / 2, r.top + r.height / 2 - (NODE_H * view.zoom) / 2)
    }
    const step = makeStep(kind, Math.round(point.x), Math.round(point.y))
    const link = anchor && !at && SPECS[kind].role === 'action' && !connectError({ ...p, steps: [...p.steps, step] }, anchor.id, step.id)
    update((x) => ({ ...x, steps: [...x.steps, step], edges: link ? [...x.edges, { id: uid('ed'), from: anchor!.id, to: step.id }] : x.edges }))
    setSel({ type: 'step', id: step.id })
  }

  const run = () => {
    if (issues.length) return toast(issues[0]!.text, 'danger')
    const r = actions.runPipeline(p.id)
    if ('error' in r) return toast(r.error, 'danger')
    setShownRunId(r.runId)
  }

  const selectedStep = sel?.type === 'step' ? byId.get(sel.id) : undefined
  const selectedEdge = sel?.type === 'edge' ? p.edges.find((e) => e.id === sel.id) : undefined

  const gridSize = 20 * view.zoom

  return (
    <div className="editor">
      <header className="editor-bar">
        <Button variant="ghost" icon={ChevronLeft} onClick={() => navigate('/app/pipelines')}>
          Pipelines
        </Button>
        <span className="editor-bar__sep" />
        <input
          className="title-input"
          value={p.name}
          aria-label="Pipeline name"
          readOnly={!canEdit}
          onChange={(e) => update((x) => ({ ...x, name: e.target.value }))}
          onBlur={(e) => !e.target.value.trim() && update((x) => ({ ...x, name: 'Untitled pipeline' }))}
          size={Math.max(12, p.name.length + 1)}
        />
        <span className="editor-bar__saved">{canEdit ? 'Saved' : 'View only'}</span>
        <div className="editor-bar__end">
          <label className="inline-toggle">
            <Toggle on={p.enabled} disabled={!canEdit} label="Enabled" onChange={(v) => update((x) => ({ ...x, enabled: v }))} />
            {p.enabled ? 'Enabled' : 'Disabled'}
          </label>
          <Button variant="primary" icon={Play} onClick={run} disabled={live} hidden={!canRun}>
            {live ? 'Running' : 'Run now'}
          </Button>
        </div>
      </header>

      <div className="editor-body">
        <aside className="palette">
          {canEdit ? (
            <>
              <PaletteGroup title="Triggers" kinds={TRIGGERS} onAdd={addStep} disabled={p.steps.some(isTrigger)} />
              <PaletteGroup title="Actions" kinds={ACTIONS} onAdd={addStep} />
              <p className="palette__hint">Drag a step onto the canvas, or click to add it after the selected step.</p>
            </>
          ) : (
            <div className="palette__locked">
              <Glyph icon={Lock} />
              <div className="palette__title">View only</div>
              <p className="palette__hint">Your role can open pipelines and their runs. Ask an admin for the editor role to change them.</p>
            </div>
          )}
        </aside>

        <div
          ref={canvas}
          className="canvas"
          onPointerDown={onCanvasDown}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-hooky-kind')) e.preventDefault()
          }}
          onDrop={(e) => {
            const kind = e.dataTransfer.getData('application/x-hooky-kind') as StepKind
            if (!kind) return
            e.preventDefault()
            const w = toWorld(e.clientX, e.clientY)
            addStep(kind, { x: w.x - NODE_W / 2, y: w.y - NODE_H / 2 })
          }}
          style={{ backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
          data-wiring={wire ? 'true' : undefined}
          data-readonly={canEdit ? undefined : 'true'}
        >
          <div className="world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
            <svg className="edges" width="1" height="1">
              {p.edges.map((e) => {
                const a = byId.get(e.from), b = byId.get(e.to)
                if (!a || !b) return null
                const pa = pos(a), pb = pos(b)
                const d = curve({ x: pa.x + NODE_W, y: pa.y + PORT_Y }, { x: pb.x, y: pb.y + PORT_Y })
                const sa = stepStatus(a.id), sb = stepStatus(b.id)
                const state = sa === 'success' && sb === 'running' ? 'flow' : sa === 'success' && (sb === 'success' || sb === 'failed') ? 'done' : undefined
                return (
                  <g key={e.id} data-selected={sel?.type === 'edge' && sel.id === e.id} data-state={state}>
                    <path className="edge" d={d} />
                    <path
                      className="edge-hit"
                      d={d}
                      onPointerDown={(ev) => {
                        ev.stopPropagation()
                        setSel({ type: 'edge', id: e.id })
                      }}
                    />
                  </g>
                )
              })}
              {wire && (() => {
                const a = byId.get(wire.from)!
                const pa = pos(a)
                const target = wire.over ? byId.get(wire.over) : undefined
                const end = target ? { x: target.x, y: target.y + PORT_Y } : wire.to
                const bad = wire.over ? !!connectError(p, wire.from, wire.over) : false
                return <path className="edge edge--wire" data-bad={bad} d={curve({ x: pa.x + NODE_W, y: pa.y + PORT_Y }, end)} />
              })()}
            </svg>

            {p.steps.map((s) => {
              const at = pos(s)
              const spec = SPECS[s.kind]
              const status = stepStatus(s.id)
              const bad = wire?.over === s.id && !!connectError(p, wire.from, s.id)
              return (
                <div
                  key={s.id}
                  className="node"
                  data-step-id={s.id}
                  data-selected={sel?.type === 'step' && sel.id === s.id}
                  data-dragging={drag?.id === s.id}
                  data-status={status}
                  data-target-ok={wire?.over === s.id ? !bad : undefined}
                  style={{ left: at.x, top: at.y, width: NODE_W, height: NODE_H }}
                  onPointerDown={(e) => onNodeDown(e, s)}
                >
                  {spec.role === 'action' && <span className="port port--in" />}
                  <KindTile kind={s.kind} />
                  <div className="node__text">
                    <div className="node__name">{s.name}</div>
                    {unreachable.has(s.id) ? (
                      <div className="node__meta node__meta--warn">
                        <Glyph icon={TriangleAlert} size={12} />
                        Not connected
                      </div>
                    ) : (
                      <div className="node__meta">{summary(s)}</div>
                    )}
                  </div>
                  {status && status !== 'queued' && <StatusIcon status={status} />}
                  <span className="port port--out" onPointerDown={(e) => onPortDown(e, s)} title="Drag to connect" />
                </div>
              )
            })}
          </div>

          {p.steps.length <= 1 && !wire && (
            <div className="canvas-hint">Add an action from the left, then drag from the dot on the right edge of a step to connect it.</div>
          )}

          <div className="canvas-tools">
            <Button size="sm" variant="ghost" icon={Minus} aria-label="Zoom out" onClick={() => zoomAt(1 / 1.2)} />
            <span className="canvas-tools__zoom">{Math.round(view.zoom * 100)}%</span>
            <Button size="sm" variant="ghost" icon={Plus} aria-label="Zoom in" onClick={() => zoomAt(1.2)} />
            <span className="canvas-tools__sep" />
            <Button size="sm" variant="ghost" icon={Maximize2} aria-label="Fit to screen" onClick={fit} />
          </div>

          {shownRun && (
            <div className="run-bar">
              <StatusIcon status={live ? 'running' : shownRun.outcome} />
              <span className="run-bar__text">
                {live ? `Running · ${duration(elapsed)}` : `${shownRun.outcome === 'success' ? 'Succeeded' : 'Failed'} in ${duration(shownRun.duration)}`}
              </span>
              <Button size="sm" onClick={() => navigate(`/app/runs/${shownRun.id}`)}>
                View run
              </Button>
              <Button size="sm" variant="ghost" icon={X} aria-label="Clear run results" onClick={() => setShownRunId(null)} />
            </div>
          )}
        </div>

        <aside className="inspector">
          {selectedStep ? (
            <fieldset className="inspector__lock" disabled={!canEdit}>
              <StepInspector key={selectedStep.id} p={p} step={selectedStep} run={shownRun} elapsed={elapsed} update={update} onDelete={removeSelection} />
            </fieldset>
          ) : selectedEdge ? (
            <fieldset className="inspector__lock" disabled={!canEdit}>
            <section className="inspector__section">
              <div className="inspector__title">Connection</div>
              <p className="inspector__text">
                {byId.get(selectedEdge.from)?.name} runs before {byId.get(selectedEdge.to)?.name}. A step waits for all of its incoming connections.
              </p>
              <Button variant="danger" icon={Trash2} onClick={removeSelection}>
                Delete connection
              </Button>
            </section>
            </fieldset>
          ) : (
            <PipelineInspector p={p} runs={runs} issues={issues.map((i) => i.text)} onSelect={(id) => setSel({ type: 'step', id })} canEdit={canEdit} />
          )}
        </aside>
      </div>
    </div>
  )
}

function PaletteGroup({ title, kinds, onAdd, disabled }: { title: string; kinds: StepKind[]; onAdd: (k: StepKind) => void; disabled?: boolean }) {
  return (
    <section className="palette__group">
      <div className="palette__title">{title}</div>
      {kinds.map((k) => (
        <button
          key={k}
          type="button"
          className="palette__item"
          draggable={!disabled}
          aria-disabled={disabled}
          title={disabled ? 'This pipeline already has a trigger' : `Add ${SPECS[k].label}`}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-hooky-kind', k)
            e.dataTransfer.effectAllowed = 'copy'
          }}
          onClick={() => onAdd(k)}
        >
          <KindTile kind={k} size={24} />
          <span className="palette__label">{SPECS[k].label}</span>
        </button>
      ))}
    </section>
  )
}

function StepInspector({ p, step, run, elapsed, update, onDelete }: {
  p: Pipeline
  step: Step
  run: Run | null
  elapsed: number
  update: (fn: (p: Pipeline) => Pipeline) => void
  onDelete: () => void
}) {
  const spec = SPECS[step.kind]
  const set = (patch: Partial<Step>) => update((x) => ({ ...x, steps: x.steps.map((s) => (s.id === step.id ? { ...s, ...patch } : s)) }))
  const setConfig = (key: string, value: string) => set({ config: { ...step.config, [key]: value } })
  const result = run?.steps.find((s) => s.stepId === step.id)
  const status = result && run ? statusAt(result, elapsed, run.duration) : undefined
  const endpoint = step.kind === 'webhook' ? `https://hooky.dev/h/${p.id}${step.config.path ?? ''}` : step.kind === 'email_in' ? step.config.address : undefined

  return (
    <>
      <section className="inspector__section">
        <div className="inspector__head">
          <KindTile kind={step.kind} />
          <div>
            <div className="inspector__title">{spec.label}</div>
            <div className="inspector__text">{spec.blurb}</div>
          </div>
        </div>
        <label className="field">
          <span className="field__label">Name</span>
          <input className="input" value={step.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        {spec.fields.map((f) => (
          <label key={f.key} className="field">
            <span className="field__label">{f.label}</span>
            {f.options ? (
              <select className="input" value={step.config[f.key] ?? ''} onChange={(e) => setConfig(f.key, e.target.value)}>
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : f.multiline ? (
              <textarea className="input input--area" rows={3} placeholder={f.placeholder} value={step.config[f.key] ?? ''} onChange={(e) => setConfig(f.key, e.target.value)} />
            ) : (
              <input className="input" placeholder={f.placeholder} value={step.config[f.key] ?? ''} onChange={(e) => setConfig(f.key, e.target.value)} spellCheck={false} />
            )}
          </label>
        ))}
        {endpoint && (
          <div className="field">
            <span className="field__label">{step.kind === 'webhook' ? 'Endpoint' : 'Send mail to'}</span>
            <div className="copy-field">
              <code>{endpoint}</code>
              <Button
                size="sm"
                variant="ghost"
                icon={Copy}
                aria-label="Copy"
                onClick={() => {
                  navigator.clipboard?.writeText(endpoint)
                  toast('Copied to the clipboard')
                }}
              />
            </div>
          </div>
        )}
        {spec.role === 'action' && <p className="inspector__text">Use {'{{trigger.field}}'} to insert data from the trigger. Failed requests retry 3 times.</p>}
      </section>

      {result && status && status !== 'queued' && (
        <section className="inspector__section">
          <div className="inspector__row">
            <div className="inspector__title">Last run</div>
            <StatusBadge status={status} />
          </div>
          {status !== 'running' && result.end !== null && result.start !== null && (
            <div className="inspector__text">
              {duration(result.end - result.start)} · {result.attempts} {result.attempts === 1 ? 'attempt' : 'attempts'}
            </div>
          )}
          <div className="mini-log">
            {result.logs
              .filter((l) => l.at <= elapsed)
              .map((l, i) => (
                <div key={i} className="mini-log__line" data-level={l.level}>
                  {l.text}
                </div>
              ))}
          </div>
        </section>
      )}

      <section className="inspector__section inspector__section--end">
        <Button variant="danger" icon={Trash2} onClick={onDelete}>
          Delete step
        </Button>
      </section>
    </>
  )
}

function PipelineInspector({ p, runs, issues, onSelect, canEdit }: { p: Pipeline; runs: Run[]; issues: string[]; onSelect: (id: string) => void; canEdit: boolean }) {
  const trigger = p.steps.find(isTrigger)
  return (
    <>
      <section className="inspector__section">
        <div className="inspector__title">Pipeline</div>
        {issues.length ? (
          <ul className="issues">
            {issues.map((t) => (
              <li key={t}>
                <Glyph icon={TriangleAlert} size={14} />
                {t}
              </li>
            ))}
          </ul>
        ) : (
          <p className="inspector__text">Ready to run. Select a step to edit it, or press Run now to test the pipeline.</p>
        )}
        <dl className="facts">
          <dt>Trigger</dt>
          <dd>{trigger ? <button className="link" onClick={() => onSelect(trigger.id)}>{trigger.name}</button> : 'None'}</dd>
          <dt>Steps</dt>
          <dd>
            {p.steps.length} of {FREE_PLAN.limits.stepsPerPipeline}
          </dd>
          <dt>Updated</dt>
          <dd>{ago(p.updatedAt)}</dd>
        </dl>
      </section>

      <section className="inspector__section">
        <div className="inspector__title">Recent runs</div>
        {runs.length === 0 ? (
          <p className="inspector__text">No runs yet.</p>
        ) : (
          <div className="mini-runs">
            {runs.slice(0, 5).map((r) => (
              <button key={r.id} type="button" className="mini-runs__row" onClick={() => navigate(`/app/runs/${r.id}`)}>
                <StatusIcon status={isLive(r) ? 'running' : r.outcome} />
                <span className="mini-runs__when">{ago(r.startedAt)}</span>
                <span className="mini-runs__dur">{duration(r.duration)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="inspector__section inspector__section--end" hidden={!canEdit}>
        <Button
          variant="danger"
          icon={Trash2}
          onClick={() => {
            if (!confirm(`Delete "${p.name}" and its run history?`)) return
            actions.deletePipeline(p.id)
            navigate('/app/pipelines')
          }}
        >
          Delete pipeline
        </Button>
      </section>
    </>
  )
}
