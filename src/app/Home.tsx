import { Activity, ArrowRight, Check, CircleGauge, Gauge, Lock, Plus, UserPlus, Users, Workflow, Zap, type LucideIcon } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { ago, duration } from '../lib/format'
import { can, ROLE_LABEL, ROLE_TEXT, type Permission } from '../lib/roles'
import { navigate, useTicker } from '../lib/router'
import { FREE_PLAN, actions, isLive, runsThisMonth, useStore } from '../lib/store'
import { Button, Glyph, Meter, StatusIcon, toast } from './ui'

const go = (to: string) => (e: MouseEvent) => {
  e.preventDefault()
  navigate(to)
}

function greeting(d = new Date()) {
  const h = d.getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

function Stat({ icon, label, value, sub, children }: { icon: LucideIcon; label: string; value: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="stat__label">
        <Glyph icon={icon} size={14} />
        {label}
      </div>
      <div className="stat__value">{value}</div>
      {sub && <div className="stat__sub">{sub}</div>}
      {children}
    </div>
  )
}

const ACCESS: { p: Permission; text: string }[] = [
  { p: 'view', text: 'Open pipelines, runs and logs' },
  { p: 'edit_pipelines', text: 'Build and change pipelines' },
  { p: 'run_pipelines', text: 'Start runs by hand' },
  { p: 'manage_members', text: 'Add teammates and set roles' },
  { p: 'manage_billing', text: 'Change the plan and reset data' },
]

export function Home() {
  const auth = useAuth()
  const pipelines = useStore((s) => s.pipelines)
  const runs = useStore((s) => s.runs)
  const used = useStore(runsThisMonth)
  const now = useTicker(runs.some((r) => isLive(r)), 500)
  if (auth.status !== 'signed-in') return null
  const { user } = auth
  const role = user.role
  const may = (p: Permission) => can(role, p)

  const live = runs.filter((r) => isLive(r, now)).length
  const recent = runs.slice(0, 50).filter((r) => !isLive(r, now))
  const ok = recent.filter((r) => r.outcome === 'success').length
  const rate = recent.length ? Math.round((ok / recent.length) * 100) : null
  const L = FREE_PLAN.limits
  const first = user.name.split(' ')[0] || user.name

  const newPipeline = () => {
    const id = actions.createPipeline()
    if (id) navigate(`/app/pipelines/${id}`)
    else toast(`The free plan allows ${L.pipelines} pipelines.`, 'danger')
  }

  const quick: { icon: LucideIcon; title: string; text: string; onClick: () => void; show: boolean }[] = [
    { icon: Plus, title: 'New pipeline', text: 'Start from a webhook, a schedule or a feed', onClick: newPipeline, show: may('edit_pipelines') },
    { icon: UserPlus, title: 'Invite a teammate', text: 'Add an editor or a viewer', onClick: () => navigate('/app/team'), show: may('manage_members') },
    { icon: Activity, title: 'Browse runs', text: 'Logs and timing for every step', onClick: () => navigate('/app/runs'), show: true },
    { icon: Gauge, title: 'Check usage', text: 'Runs and pipelines against the plan', onClick: () => navigate('/app/usage'), show: true },
  ]

  return (
    <div className="page home">
      <header className="home__hero">
        <div>
          <div className="home__eyebrow">
            {user.workspace.name}
            <span className="role-pill" data-role={role}>
              {ROLE_LABEL[role]}
            </span>
          </div>
          <h1 className="home__title">
            {greeting()}, {first}
          </h1>
          <p className="page-sub">
            {live ? `${live} ${live === 1 ? 'run is' : 'runs are'} in progress right now.` : 'All quiet. No runs are in progress right now.'}
          </p>
        </div>
        {may('edit_pipelines') && (
          <Button variant="primary" size="lg" icon={Plus} onClick={newPipeline}>
            New pipeline
          </Button>
        )}
      </header>

      <section className="home__stats">
        <Stat icon={Workflow} label="Pipelines" value={pipelines.length} sub={`${pipelines.filter((p) => p.enabled).length} enabled · ${L.pipelines} on the plan`} />
        <Stat icon={Zap} label="Runs this month" value={used.toLocaleString()} sub={`of ${L.runsPerMonth.toLocaleString()}`}>
          <Meter value={used} max={L.runsPerMonth} />
        </Stat>
        <Stat icon={CircleGauge} label="Success rate" value={rate === null ? '—' : `${rate}%`} sub={recent.length ? `Last ${recent.length} finished runs` : 'No finished runs yet'} />
        <Stat icon={Activity} label="Live now" value={live} sub={live ? 'Open Runs to watch them' : 'Nothing running'} />
      </section>

      <div className="home__grid">
        <section className="card">
          <div className="card__head">
            <span className="card__title">Recent runs</span>
            <a href="/app/runs" className="link link--arrow" onClick={go('/app/runs')}>
              All runs <Glyph icon={ArrowRight} size={14} />
            </a>
          </div>
          {runs.length === 0 ? (
            <div className="home__empty">
              <p className="page-sub">No runs yet. {may('run_pipelines') ? 'Open a pipeline and press Run now.' : 'Runs appear here when a pipeline fires.'}</p>
            </div>
          ) : (
            <div className="home__runs">
              {runs.slice(0, 7).map((r) => (
                <a key={r.id} href={`/app/runs/${r.id}`} className="home__run" onClick={go(`/app/runs/${r.id}`)}>
                  <StatusIcon status={isLive(r, now) ? 'running' : r.outcome} />
                  <span className="cell-strong">{r.pipelineName}</span>
                  <span className="cell-faint">{ago(r.startedAt, now)}</span>
                  <span className="cell-faint cell-num">{isLive(r, now) ? '…' : duration(r.duration)}</span>
                </a>
              ))}
            </div>
          )}
        </section>

        <div className="home__side">
          <section className="card">
            <div className="card__head">
              <span className="card__title">Quick actions</span>
            </div>
            <div className="quick">
              {quick
                .filter((q) => q.show)
                .map((q) => (
                  <button key={q.title} type="button" className="quick__item" onClick={q.onClick}>
                    <span className="quick__icon">
                      <Glyph icon={q.icon} />
                    </span>
                    <span>
                      <span className="quick__title">{q.title}</span>
                      <span className="quick__text">{q.text}</span>
                    </span>
                  </button>
                ))}
            </div>
          </section>

          <section className="card">
            <div className="card__head">
              <span className="card__title">Your access</span>
              <span className="card__hint">{ROLE_TEXT[role]}</span>
            </div>
            <ul className="access">
              {ACCESS.map((a) => (
                <li key={a.p} data-ok={may(a.p)}>
                  <Glyph icon={may(a.p) ? Check : Lock} size={14} />
                  {a.text}
                </li>
              ))}
            </ul>
            {!may('manage_members') && (
              <p className="access__note">
                <Glyph icon={Users} size={14} /> Need more access? Ask an admin on the{' '}
                <a href="/app/team" className="link" onClick={go('/app/team')}>
                  Team
                </a>{' '}
                page.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
