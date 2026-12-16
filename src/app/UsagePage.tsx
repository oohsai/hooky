import { RotateCcw } from 'lucide-react'
import { FREE_PLAN, actions, runsThisMonth, useCan, useStore } from '../lib/store'
import { Button, Meter, PageHeader } from './ui'

export function UsagePage() {
  const pipelines = useStore((s) => s.pipelines)
  const used = useStore(runsThisMonth)
  const canReset = useCan('manage_billing')
  const biggest = Math.max(0, ...pipelines.map((p) => p.steps.length))
  const L = FREE_PLAN.limits
  const rows = [
    { label: 'Runs this month', value: used, max: L.runsPerMonth },
    { label: 'Pipelines', value: pipelines.length, max: L.pipelines },
    { label: 'Steps in your largest pipeline', value: biggest, max: L.stepsPerPipeline },
  ]
  return (
    <div className="page">
      <PageHeader title="Usage" sub="Free plan. Paid plans come later." />
      <section className="card usage">
        {rows.map((r) => (
          <div key={r.label} className="usage__row">
            <div className="usage__line">
              <span className="usage__label">{r.label}</span>
              <span className="usage__value">
                {r.value.toLocaleString()} <span className="cell-faint">/ {r.max.toLocaleString()}</span>
              </span>
            </div>
            <Meter value={r.value} max={r.max} />
          </div>
        ))}
        <div className="usage__row usage__line">
          <span className="usage__label">Log retention</span>
          <span className="usage__value">{L.logRetentionDays} days</span>
        </div>
      </section>

      {canReset && <section className="card usage">
        <div className="usage__line">
          <div>
            <div className="usage__label">Demo data</div>
            <p className="page-sub">This preview keeps data in your browser. Reset it to the sample pipelines.</p>
          </div>
          <Button
            icon={RotateCcw}
            onClick={() => {
              if (confirm('Replace all pipelines and runs with the sample data?')) actions.reset()
            }}
          >
            Reset demo data
          </Button>
        </div>
      </section>}
    </div>
  )
}
