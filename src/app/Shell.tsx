import { Activity, Gauge, House, LogOut, Users, Workflow, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { initials, signOut, useAuth } from '../lib/auth'
import { ROLE_LABEL } from '../lib/roles'
import { navigate, usePath, useTicker } from '../lib/router'
import { FREE_PLAN, isLive, runsThisMonth, useStore } from '../lib/store'
import { Glyph, Meter } from './ui'

function NavItem({ to, icon, label, count, exact }: { to: string; icon: LucideIcon; label: string; count?: number; exact?: boolean }) {
  const path = usePath()
  const active = exact ? path === to : path.startsWith(to)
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
          <NavItem to="/app" icon={House} label="Home" exact />
          <NavItem to="/app/pipelines" icon={Workflow} label="Pipelines" />
          <NavItem to="/app/runs" icon={Activity} label="Runs" count={live} />
          <NavItem to="/app/team" icon={Users} label="Team" />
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
        <UserCard />
      </aside>
      <main className="main">{children}</main>
    </div>
  )
}

function UserCard() {
  const auth = useAuth()
  if (auth.status !== 'signed-in') return null
  const { user } = auth
  return (
    <div className="user-card">
      <span className="avatar" aria-hidden>
        {initials(user.name)}
      </span>
      <span className="user-card__who">
        <span className="user-card__name">{user.name}</span>
        <span className="user-card__meta">
          {ROLE_LABEL[user.role]} · {user.workspace.name}
        </span>
      </span>
      <button
        type="button"
        className="user-card__out"
        title="Log out"
        aria-label="Log out"
        onClick={async () => {
          await signOut()
          navigate('/login')
        }}
      >
        <Glyph icon={LogOut} />
      </button>
    </div>
  )
}
