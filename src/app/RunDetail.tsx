import { ChevronLeft, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { SPECS } from '../lib/catalog'
import { statusAt } from '../lib/engine'
import { clock, duration, offset } from '../lib/format'
import { navigate, useTicker } from '../lib/router'
import { actions, isLive, useCan, useStore } from '../lib/store'
import type { Run } from '../lib/types'
import { Button, KindTile, StatusBadge, StatusIcon, toast } from './ui'

export function RunDetail({ id }: { id: string }) {
  const run = useStore((s) => s.runs.find((r) => r.id === id))
  const pipelineExists = useStore((s) => !!run && s.pipelines.some((p) => p.id === run.pipelineId))
  const [picked, setPicked] = useState<string | null>(null)
  const canRun = useCan('run_pipelines')
  const live = !!run && isLive(run)
  const now = useTicker(live, 50)

  if (!run) {
    return (
      <div className="page">
        <div className="empty">
          <div className="empty__title">Run not found</div>
          <Button onClick={() => navigate('/app/runs')}>Back to runs</Button>
        </div>
      </div>
    )
  }

  const elapsed = live ? now - run.startedAt : run.duration
  const status = live ? 'running' : run.outcome
  const retries = run.steps.reduce((n, s) => n + Math.max(0, s.attempts - 1), 0)

  return (
    <div className="page page--wide">
      <div className="crumbs">
        <Button variant="ghost" size="sm" icon={ChevronLeft} onClick={() => navigate('/app/runs')}>
          Runs
        </Button>
      </div>
      <header className="page-header">
        <div>
          <div className="run-title">
            <h1 className="page-title">{run.pipelineName}</h1>
            <StatusBadge status={status} />
          </div>
          <p className="page-sub cell-mono">{run.id}</p>
        </div>
        <div className="page-actions">
          {pipelineExists && (
            <>
              <Button onClick={() => navigate(`/app/pipelines/${run.pipelineId}`)}>Open pipeline</Button>
              <Button
                variant="primary"
                icon={RotateCcw}
                hidden={!canRun}
                disabled={live}
                onClick={() => {
                  const r = actions.runPipeline(run.pipelineId)
                  if ('error' in r) toast(r.error, 'danger')
                  else navigate(`/app/runs/${r.runId}`)
                }}
              >
                Run again
              </Button>
            </>
          )}
        </div>
      </header>

      <dl className="stats">
        <div>
          <dt>Started</dt>
          <dd>{clock(run.startedAt)}</dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{duration(elapsed)}</dd>
        </div>
        <div>
          <dt>Trigger</dt>
          <dd>{SPECS[run.trigger].label}</dd>
        </div>
        <div>
          <dt>Steps</dt>
          <dd>{run.steps.length}</dd>
        </div>
        <div>
          <dt>Retries</dt>
          <dd>{retries}</dd>
        </div>
      </dl>

      <div className="run-grid">
        <Waterfall run={run} elapsed={elapsed} picked={picked} onPick={setPicked} />
        <Logs run={run} elapsed={elapsed} picked={picked} onClear={() => setPicked(null)} />
      </div>
    </div>
  )
}

function ticks(total: number) {
  const steps = [50, 100, 250, 500, 1000, 2000, 5000, 10000]
  const step = steps.find((s) => total / s <= 5) ?? 10000
  const out: number[] = []
  for (let t = 0; t <= total; t += step) out.push(t)
  return out
}

function Waterfall({ run, elapsed, picked, onPick }: { run: Run; elapsed: number; picked: string | null; onPick: (id: string | null) => void }) {
  const total = Math.max(run.duration, 1)
  const pct = (ms: number) => `${(ms / total) * 100}%`
  return (
    <section className="card waterfall">
      <div className="card__head">
        <div className="card__title">Timeline</div>
        <div className="card__hint">Steps with the same parents run in parallel</div>
      </div>
      <div className="waterfall__axis">
        <span />
        <div className="waterfall__ticks">
          {ticks(total).map((t) => (
            <span key={t} style={{ left: pct(t) }}>
              {duration(t)}
            </span>
          ))}
        </div>
      </div>
      {run.steps.map((s) => {
        const st = statusAt(s, elapsed, run.duration)
        const end = s.end === null ? null : Math.min(s.end, elapsed)
        return (
          <button key={s.stepId} type="button" className="waterfall__row" data-picked={picked === s.stepId} onClick={() => onPick(picked === s.stepId ? null : s.stepId)}>
            <span className="waterfall__name">
              <KindTile kind={s.kind} size={22} />
              <span className="waterfall__label">{s.name}</span>
              <StatusIcon status={st} />
            </span>
            <span className="waterfall__track">
              {ticks(total).map((t) => (
                <i key={t} className="waterfall__grid" style={{ left: pct(t) }} />
              ))}
              {s.start !== null && end !== null && elapsed >= s.start && (
                <span className="waterfall__bar" data-status={st} style={{ left: pct(s.start), width: `max(3px, ${pct(end - s.start)})` }}>
                  {s.attempts > 1 && st !== 'running' && <em>{s.attempts}×</em>}
                </span>
              )}
              {s.start === null && st === 'skipped' && <span className="waterfall__skip">Skipped</span>}
              {elapsed < run.duration && <i className="waterfall__now" style={{ left: pct(elapsed) }} />}
            </span>
          </button>
        )
      })}
    </section>
  )
}

function Logs({ run, elapsed, picked, onClear }: { run: Run; elapsed: number; picked: string | null; onClear: () => void }) {
  const steps = picked ? run.steps.filter((s) => s.stepId === picked) : run.steps
  const lines = steps
    .flatMap((s) => s.logs.map((l) => ({ ...l, step: s.name })))
    .filter((l) => l.at <= elapsed)
    .sort((a, b) => a.at - b.at)
  const pickedName = picked && run.steps.find((s) => s.stepId === picked)?.name
  return (
    <section className="card logs">
      <div className="card__head">
        <div className="card__title">{pickedName ? `Logs · ${pickedName}` : 'Logs'}</div>
        {picked ? (
          <button type="button" className="link" onClick={onClear}>
            Show all steps
          </button>
        ) : (
          <div className="card__hint">Select a step to filter</div>
        )}
      </div>
      <div className="logs__body">
        {lines.map((l, i) => (
          <div key={i} className="log-line" data-level={l.level}>
            <span className="log-line__at">{offset(l.at)}</span>
            {!picked && <span className="log-line__step">{l.step}</span>}
            <span className="log-line__text">{l.text}</span>
          </div>
        ))}
        {lines.length === 0 && <div className="log-line log-line--empty">Waiting for output…</div>}
      </div>
    </section>
  )
}
