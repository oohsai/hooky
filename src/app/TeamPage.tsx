import { Copy, RefreshCw, Trash2, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, initials, useAuth } from '../lib/auth'
import { can, ROLE_LABEL, ROLE_TEXT, ROLES, type Role } from '../lib/roles'
import { Button, Glyph, PageHeader, toast } from './ui'

interface Member {
  id: string
  email: string
  name: string
  role: Role
  createdAt: string
}

/** A first password the admin hands over; long and random, with no look-alike letters. */
function makePassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const s = Array.from(bytes, (b) => abc[b % abc.length]).join('')
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}`
}

export function TeamPage() {
  const auth = useAuth()
  const me = auth.status === 'signed-in' ? auth.user : null
  const manage = can(me?.role, 'manage_members')
  const [team, setTeam] = useState<{ members: Member[]; maxMembers: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api<{ members: Member[]; maxMembers: number }>('/api/team')
      .then((t) => {
        setTeam(t)
        setError(null)
      })
      .catch((e) => setError((e as Error).message))
  }, [])
  useEffect(load, [load])

  const setRole = async (m: Member, role: Role) => {
    try {
      await api(`/api/team/${m.id}`, { method: 'PATCH', body: { role } })
      toast(`${m.name} is now ${/^[AEIOU]/.test(ROLE_LABEL[role]) ? 'an' : 'a'} ${ROLE_LABEL[role]}.`)
      load()
    } catch (e) {
      toast((e as Error).message, 'danger')
    }
  }

  const remove = async (m: Member) => {
    if (!confirm(`Remove ${m.name} (${m.email})? They are signed out at once.`)) return
    try {
      await api(`/api/team/${m.id}`, { method: 'DELETE' })
      toast(`Removed ${m.name}.`)
      load()
    } catch (e) {
      toast((e as Error).message, 'danger')
    }
  }

  if (!me) return null
  const full = !!team && team.members.length >= team.maxMembers
  return (
    <div className="page">
      <PageHeader
        title="Team"
        sub={team ? `${team.members.length} of ${team.maxMembers} seats in ${me.workspace.name}. ${manage ? 'Roles decide what each person can do.' : 'Only an admin can change the team.'}` : me.workspace.name}
      />

      {error && <div className="auth__error">{error}</div>}

      <section className="table team-table">
        <div className="table__head">
          <span>Member</span>
          <span>Role</span>
          <span>Can</span>
          <span />
        </div>
        {!team && !error && <div className="table__row cell-faint">Loading the team…</div>}
        {team?.members.map((m) => (
          <div key={m.id} className="table__row">
            <span className="cell-inline">
              <span className="avatar" aria-hidden>
                {initials(m.name)}
              </span>
              <span className="cell-title">
                <span className="cell-strong">
                  {m.name}
                  {m.id === me.id && <span className="cell-faint"> · you</span>}
                </span>
                <span className="cell-faint">{m.email}</span>
              </span>
            </span>
            <span>
              {manage && m.id !== me.id ? (
                <select className="input input--inline" value={m.role} aria-label={`Role of ${m.name}`} onChange={(e) => setRole(m, e.target.value as Role)}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="role-pill" data-role={m.role}>
                  {ROLE_LABEL[m.role]}
                </span>
              )}
            </span>
            <span className="cell-faint">{ROLE_TEXT[m.role]}</span>
            <span className="cell-end">{manage && m.id !== me.id && <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${m.name}`} title="Remove" onClick={() => remove(m)} />}</span>
          </div>
        ))}
      </section>

      {manage && <AddMember disabled={full} max={team?.maxMembers} onAdded={load} />}
    </div>
  )
}

function AddMember({ disabled, max, onAdded }: { disabled: boolean; max?: number; onAdded: () => void }) {
  const [f, setF] = useState({ name: '', email: '', role: ROLES[ROLES.length - 1] as Role, password: makePassword() })
  const [busy, setBusy] = useState(false)
  const [added, setAdded] = useState<{ email: string; password: string } | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/team', { method: 'POST', body: f })
      setAdded({ email: f.email, password: f.password })
      setF({ name: '', email: '', role: f.role, password: makePassword() })
      onAdded()
    } catch (err) {
      toast((err as Error).message, 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card usage team-add">
      <div>
        <div className="usage__label">Add a teammate</div>
        <p className="page-sub">{disabled ? `All ${max} seats are in use. Remove someone first.` : 'They sign in with this email and the first password below. Send it to them over a private channel.'}</p>
      </div>
      <form className="team-add__form" onSubmit={submit}>
        <input className="input" placeholder="Name" aria-label="Name" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} disabled={disabled} />
        <input className="input" type="email" placeholder="Email" aria-label="Email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} disabled={disabled} />
        <select className="input" aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })} disabled={disabled}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <span className="team-add__password">
          <input className="input cell-mono" aria-label="First password" required minLength={10} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} disabled={disabled} />
          <Button size="sm" variant="ghost" icon={RefreshCw} aria-label="New password" title="New password" onClick={() => setF({ ...f, password: makePassword() })} disabled={disabled} />
        </span>
        <button type="submit" className="btn btn--primary btn--md" disabled={disabled || busy}>
          <Glyph icon={UserPlus} />
          <span className="btn__label">Add</span>
        </button>
      </form>
      {added && (
        <div className="team-add__done" role="status">
          <span>
            Added <strong>{added.email}</strong>. First password: <code>{added.password}</code>
          </span>
          <Button
            size="sm"
            icon={Copy}
            onClick={() => {
              navigator.clipboard?.writeText(`Email: ${added.email}\nPassword: ${added.password}\nSign in: ${location.origin}/login`)
              toast('Copied the sign-in details.')
            }}
          >
            Copy details
          </Button>
        </div>
      )}
    </section>
  )
}
