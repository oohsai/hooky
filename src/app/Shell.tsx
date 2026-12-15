import { Activity, Gauge, Workflow, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { navigate, usePath, useTicker } from '../lib/router'
import { FREE_PLAN, isLive, runsThisMonth, useStore } from '../lib/store'
import { Glyph, Meter } from './ui'

function NavItem({ to, icon, label, count }: { to: string; icon: LucideIcon; label: string; count?: number }) {
  const path = usePath()
  const active = path.startsWith(to)
  return (
    <a
      href={to}
      className="nav-item"
      data-active={active}
      onClick={(e) => {
        e.preventDefault()
        navigate(to)
      }}
    >
      <Glyph icon={icon} />
      <span>{label}</span>
      {!!count && <span className="nav-count">{count}</span>}
    </a>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const runs = useStore((s) => s.runs)
  const used = useStore(runsThisMonth)
  const live = runs.filter((r) => isLive(r)).length
  useTicker(live > 0, 500)
  return (
    <div className="shell">
      <aside className="sidebar">
        <a
          href="/"
          className="wordmark"
          onClick={(e) => {
            e.preventDefault()
            navigate('/')
          }}
        >
          hooky
        </a>
        <nav className="nav">
          <NavItem to="/app/pipelines" icon={Workflow} label="Pipelines" />
          <NavItem to="/app/runs" icon={Activity} label="Runs" count={live} />
          <NavItem to="/app/usage" icon={Gauge} label="Usage" />
        </nav>
        <a
          href="/app/usage"
          className="plan-card"
          onClick={(e) => {
            e.preventDefault()
            navigate('/app/usage')
          }}
        >
          <div className="plan-card__row">
            <span className="plan-card__name">Free plan</span>
            <span className="plan-card__value">
              {used.toLocaleString()} / {FREE_PLAN.limits.runsPerMonth.toLocaleString()}
            </span>
          </div>
          <Meter value={used} max={FREE_PLAN.limits.runsPerMonth} />
          <div className="plan-card__hint">Runs this month</div>
        </a>
      </aside>
      <main className="main">{children}</main>
    </div>
  )
}
