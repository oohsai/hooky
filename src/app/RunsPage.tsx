import { useState } from 'react'
import { SPECS } from '../lib/catalog'
import { ago, duration } from '../lib/format'
import { navigate, useTicker } from '../lib/router'
import { isLive, useStore } from '../lib/store'
import { KindTile, PageHeader, StatusBadge } from './ui'

const FILTERS = ['All', 'Running', 'Succeeded', 'Failed'] as const
type Filter = (typeof FILTERS)[number]

export function RunsPage() {
  const runs = useStore((s) => s.runs)
  const [filter, setFilter] = useState<Filter>('All')
  const now = useTicker(runs.some((r) => isLive(r)), 250)
  const statusOf = (r: (typeof runs)[number]) => (isLive(r, now) ? 'running' : r.outcome)
  const shown = runs.filter((r) => {
    const s = statusOf(r)
    return filter === 'All' || (filter === 'Running' && s === 'running') || (filter === 'Succeeded' && s === 'success') || (filter === 'Failed' && s === 'failed')
  })

  return (
    <div className="page">
      <PageHeader title="Runs" sub="Each run keeps its logs and timing for 7 days on the free plan." />
      <div className="segmented" role="tablist">
        {FILTERS.map((f) => (
          <button key={f} type="button" role="tab" aria-selected={filter === f} className="segmented__item" onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <div className="empty">
          <div className="empty__title">No runs here</div>
          <p className="empty__text">Open a pipeline and press Run now to make one.</p>
        </div>
      ) : (
        <div className="table runs-table">
          <div className="table__head">
            <span>Status</span>
            <span>Pipeline</span>
            <span>Trigger</span>
            <span>Started</span>
            <span className="cell-num">Duration</span>
          </div>
          {shown.map((r) => {
            const s = statusOf(r)
            return (
              <div key={r.id} className="table__row is-link" onClick={() => navigate(`/app/runs/${r.id}`)}>
                <span>
                  <StatusBadge status={s} />
                </span>
                <span className="cell-title">
                  <span className="cell-strong">{r.pipelineName}</span>
                  <span className="cell-faint cell-mono">{r.id}</span>
                </span>
                <span className="cell-inline">
                  <KindTile kind={r.trigger} size={22} />
                  {SPECS[r.trigger].label}
                </span>
                <span>{ago(r.startedAt, now)}</span>
                <span className="cell-num">{s === 'running' ? duration(now - r.startedAt) : duration(r.duration)}</span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
