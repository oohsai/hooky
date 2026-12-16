import { Play, Plus } from 'lucide-react'
import { SPECS } from '../lib/catalog'
import { isTrigger } from '../lib/dag'
import { ago } from '../lib/format'
import { navigate, useTicker } from '../lib/router'
import { FREE_PLAN, actions, isLive, useCan, useStore } from '../lib/store'
import { Button, KindTile, PageHeader, StatusIcon, Toggle, toast } from './ui'

export function PipelinesPage() {
  const pipelines = useStore((s) => s.pipelines)
  const runs = useStore((s) => s.runs)
  const now = useTicker(runs.some((r) => isLive(r)), 500)
  const full = pipelines.length >= FREE_PLAN.limits.pipelines
  const canEdit = useCan('edit_pipelines')
  const canRun = useCan('run_pipelines')

  const create = () => {
    const id = actions.createPipeline()
    if (id) navigate(`/app/pipelines/${id}`)
    else toast(`The free plan allows ${FREE_PLAN.limits.pipelines} pipelines.`, 'danger')
  }

  return (
    <div className="page">
      <PageHeader title="Pipelines" sub={`${pipelines.length} of ${FREE_PLAN.limits.pipelines} on the free plan`}>
        {canEdit && (
          <Button variant="primary" icon={Plus} onClick={create} disabled={full} title={full ? 'Pipeline limit reached' : undefined}>
            New pipeline
          </Button>
        )}
      </PageHeader>

      {pipelines.length === 0 ? (
        <div className="empty">
          <div className="empty__title">No pipelines yet</div>
          <p className="empty__text">A pipeline starts with a trigger, such as a webhook or a schedule, and runs actions after it.</p>
          {canEdit ? (
            <Button variant="primary" icon={Plus} onClick={create}>
              New pipeline
            </Button>
          ) : (
            <p className="empty__text">Ask an editor or an admin to create the first one.</p>
          )}
        </div>
      ) : (
        <div className="table pipelines-table">
          <div className="table__head">
            <span>Name</span>
            <span>Trigger</span>
            <span>Last run</span>
            <span>Runs</span>
            <span>Enabled</span>
            <span />
          </div>
          {pipelines.map((p) => {
            const trigger = p.steps.find(isTrigger)
            const own = runs.filter((r) => r.pipelineId === p.id)
            const last = own[0]
            return (
              <div key={p.id} className="table__row is-link" onClick={() => navigate(`/app/pipelines/${p.id}`)}>
                <span className="cell-title">
                  <span className="cell-strong">{p.name}</span>
                  <span className="cell-faint">{p.steps.length} steps</span>
                </span>
                <span className="cell-inline">
                  {trigger ? (
                    <>
                      <KindTile kind={trigger.kind} size={22} />
                      {SPECS[trigger.kind].label}
                    </>
                  ) : (
                    <span className="cell-faint">None</span>
                  )}
                </span>
                <span className="cell-inline">
                  {last ? (
                    <>
                      <StatusIcon status={isLive(last, now) ? 'running' : last.outcome} />
                      {ago(last.startedAt, now)}
                    </>
                  ) : (
                    <span className="cell-faint">Never</span>
                  )}
                </span>
                <span className="cell-num">{own.length}</span>
                <span onClick={(e) => e.stopPropagation()}>
                  <Toggle on={p.enabled} disabled={!canEdit} label={`Enable ${p.name}`} onChange={(v) => actions.updatePipeline(p.id, (x) => ({ ...x, enabled: v }))} />
                </span>
                <span className="cell-end" onClick={(e) => e.stopPropagation()}>
                  <Button
                    size="sm"
                    icon={Play}
                    hidden={!canRun}
                    title="Run now"
                    aria-label={`Run ${p.name} now`}
                    onClick={() => {
                      const r = actions.runPipeline(p.id)
                      if ('error' in r) toast(r.error, 'danger')
                      else navigate(`/app/runs/${r.runId}`)
                    }}
                  />
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
