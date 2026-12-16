import {
  CircleCheck, CircleDashed, CircleSlash, CircleX, Clock, Forward, Globe, Hash, Inbox, LoaderCircle, Mail, MessagesSquare,
  RefreshCw, Rss, Send, Webhook, type LucideIcon, type LucideProps,
} from 'lucide-react'
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { StepKind, StepStatus } from '../lib/types'

/** One family, one size, one stroke for the whole app. */
export function Glyph({ icon: I, size = 16, ...rest }: { icon: LucideIcon; size?: number } & Omit<LucideProps, 'ref'>) {
  return <I size={size} strokeWidth={1.5} absoluteStrokeWidth aria-hidden {...rest} />
}

export const KIND_ICON: Record<StepKind, LucideIcon> = {
  webhook: Webhook,
  cron: Clock,
  email_in: Inbox,
  rss: Rss,
  poll: RefreshCw,
  http: Globe,
  slack: Hash,
  discord: MessagesSquare,
  telegram: Send,
  email: Mail,
  webhook_out: Forward,
}

export function KindTile({ kind, size = 28 }: { kind: StepKind; size?: number }) {
  return (
    <span className="kind-tile" data-kind={kind} style={{ width: size, height: size }}>
      <Glyph icon={KIND_ICON[kind]} size={size >= 28 ? 16 : 14} />
    </span>
  )
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
export function Button({ variant = 'secondary', size = 'md', icon, children, className, ...rest }: {
  variant?: Variant
  size?: 'sm' | 'md' | 'lg'
  icon?: LucideIcon
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`btn btn--${variant} btn--${size}${children ? '' : ' btn--icon'}${className ? ` ${className}` : ''}`} {...rest}>
      {icon && <Glyph icon={icon} size={size === 'sm' ? 14 : 16} />}
      {children && <span className="btn__label">{children}</span>}
    </button>
  )
}

const STATUS: Record<StepStatus, { label: string; tone: string; icon: LucideIcon }> = {
  queued: { label: 'Queued', tone: 'neutral', icon: CircleDashed },
  running: { label: 'Running', tone: 'accent', icon: LoaderCircle },
  success: { label: 'Succeeded', tone: 'success', icon: CircleCheck },
  failed: { label: 'Failed', tone: 'danger', icon: CircleX },
  skipped: { label: 'Skipped', tone: 'neutral', icon: CircleSlash },
}

export function StatusBadge({ status }: { status: StepStatus }) {
  const s = STATUS[status]
  return (
    <span className="badge" data-tone={s.tone}>
      <Glyph icon={s.icon} size={14} className={status === 'running' ? 'spin' : undefined} />
      {s.label}
    </span>
  )
}

export function StatusIcon({ status }: { status: StepStatus }) {
  const s = STATUS[status]
  return (
    <span className="status-icon" data-tone={s.tone} title={s.label}>
      <Glyph icon={s.icon} size={16} className={status === 'running' ? 'spin' : undefined} />
    </span>
  )
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="toggle" data-on={on} disabled={disabled} onClick={() => onChange(!on)}>
      <span className="toggle__thumb" />
    </button>
  )
}

export function Meter({ value, max, tone }: { value: number; max: number; tone?: 'warning' | 'danger' }) {
  const pct = Math.min(100, (value / max) * 100)
  return (
    <div className="meter" data-tone={tone ?? (pct >= 90 ? 'danger' : pct >= 75 ? 'warning' : undefined)} role="meter" aria-valuenow={value} aria-valuemax={max}>
      <div className="meter__fill" style={{ width: `${pct}%` }} />
    </div>
  )
}

export function PageHeader({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </header>
  )
}

// A single toast at the foot of the window, for errors and confirmations
let push: ((t: { text: string; tone?: 'danger' }) => void) | null = null
export const toast = (text: string, tone?: 'danger') => push?.({ text, tone })

export function Toaster() {
  const [t, setT] = useState<{ text: string; tone?: 'danger'; key: number } | null>(null)
  useEffect(() => {
    push = (next) => setT({ ...next, key: Date.now() })
    return () => {
      push = null
    }
  }, [])
  useEffect(() => {
    if (!t) return
    const id = setTimeout(() => setT(null), 3200)
    return () => clearTimeout(id)
  }, [t])
  return (
    <div className="toaster" aria-live="polite">
      {t && (
        <div key={t.key} className="toast" data-tone={t.tone}>
          {t.text}
        </div>
      )}
    </div>
  )
}
