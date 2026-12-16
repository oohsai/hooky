import { CircleCheck, Hash, Mail, Webhook, type LucideIcon } from 'lucide-react'
import { Glyph } from '../app/ui'

const NODES: { id: string; x: number; y: number; icon: LucideIcon; label: string; meta: string }[] = [
  { id: 'in', x: 0, y: 92, icon: Webhook, label: 'Order webhook', meta: 'POST /orders' },
  { id: 'slack', x: 196, y: 24, icon: Hash, label: 'Post to #sales', meta: '212 ms' },
  { id: 'mail', x: 196, y: 160, icon: Mail, label: 'Send receipt', meta: '388 ms' },
  { id: 'done', x: 392, y: 92, icon: CircleCheck, label: 'Join', meta: 'Run succeeded' },
]

const W = 168
const H = 52
const mid = (n: (typeof NODES)[number], side: 'l' | 'r') => ({ x: n.x + (side === 'r' ? W : 0), y: n.y + H / 2 })

/** A small pipeline that fans out and joins, drawn for the sign-in screens. */
export function AuthArt() {
  const by = Object.fromEntries(NODES.map((n) => [n.id, n]))
  const edges = [
    ['in', 'slack'],
    ['in', 'mail'],
    ['slack', 'done'],
    ['mail', 'done'],
  ] as const
  return (
    <div className="auth-art">
      <svg className="auth-art__edges" viewBox="0 0 560 236" preserveAspectRatio="xMidYMid meet">
        {edges.map(([a, b], i) => {
          const p = mid(by[a]!, 'r')
          const q = mid(by[b]!, 'l')
          const c = (p.x + q.x) / 2
          const d = `M${p.x},${p.y} C${c},${p.y} ${c},${q.y} ${q.x},${q.y}`
          return (
            <g key={i}>
              <path d={d} className="auth-art__edge" />
              <path d={d} className="auth-art__pulse" style={{ animationDelay: `${(i % 2) * 0.35 + (i >= 2 ? 1.1 : 0)}s` }} />
            </g>
          )
        })}
      </svg>
      {NODES.map((n, i) => (
        <div key={n.id} className="auth-art__node" style={{ left: `${(n.x / 560) * 100}%`, top: `${(n.y / 236) * 100}%`, animationDelay: `${i * 0.12}s` }}>
          <span className="auth-art__icon">
            <Glyph icon={n.icon} size={14} />
          </span>
          <span>
            <span className="auth-art__label">{n.label}</span>
            <span className="auth-art__meta">{n.meta}</span>
          </span>
        </div>
      ))}
    </div>
  )
}
