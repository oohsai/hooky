import { ArrowRight, Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { Glyph } from '../app/ui'
import { authConfig, demoSignIn, signIn, signUp, safeNext, useAuth, type AuthConfig } from '../lib/auth'
import { ROLE_LABEL, ROLE_TEXT, type Role } from '../lib/roles'
import { navigate } from '../lib/router'
import { AuthArt } from './AuthArt'

const go = (to: string) => (e: MouseEvent) => {
  e.preventDefault()
  navigate(to)
}

const nextParam = () => safeNext(new URLSearchParams(location.search).get('next'))

/** Sends a signed-in visitor on to the app. */
function useLeaveWhenSignedIn() {
  const auth = useAuth()
  useEffect(() => {
    if (auth.status === 'signed-in') navigate(nextParam())
  }, [auth.status])
}

function AuthLayout({ title, sub, children, footer }: { title: string; sub: ReactNode; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth__main">
        <a href="/" className="wordmark auth__brand" onClick={go('/')}>
          hooky
        </a>
        <div className="auth__panel">
          <h1 className="auth__title">{title}</h1>
          <p className="auth__sub">{sub}</p>
          {children}
        </div>
        <p className="auth__footer">{footer}</p>
      </div>
      <aside className="auth__aside" aria-hidden>
        <div className="auth__aside-inner">
          <AuthArt />
          <blockquote className="auth__quote">
            “Orders come in through a webhook. Slack, the CRM and the receipt email fire at once, and every run keeps its logs.”
          </blockquote>
          <ul className="auth__points">
            <li>Steps run in parallel and join</li>
            <li>Retries with backoff on failed requests</li>
            <li>Roles for admins, editors and viewers</li>
          </ul>
        </div>
      </aside>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint && <div className="auth__hint">{hint}</div>}
    </div>
  )
}

function PasswordInput({ id, autoComplete, value, onChange, minLength }: { id: string; autoComplete: string; value: string; onChange: (v: string) => void; minLength?: number }) {
  const [shown, setShown] = useState(false)
  return (
    <div className="auth__password">
      <input
        id={id}
        className="input"
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        required
        minLength={minLength}
        maxLength={200}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className="auth__reveal" onClick={() => setShown((v) => !v)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}>
        <Glyph icon={shown ? EyeOff : Eye} />
      </button>
    </div>
  )
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button type="submit" className="btn btn--primary btn--lg auth__submit" disabled={busy} aria-busy={busy}>
      {busy && <Glyph icon={LoaderCircle} className="spin" />}
      <span className="btn__label">{children}</span>
    </button>
  )
}

function ErrorNote({ text }: { text: string | null }) {
  return text ? (
    <div className="auth__error" role="alert">
      {text}
    </div>
  ) : null
}

function useConfig() {
  const [config, setConfig] = useState<AuthConfig | null>(null)
  useEffect(() => {
    authConfig().then(setConfig)
  }, [])
  return config
}

function DemoRoles({ roles }: { roles: AuthConfig['demo'] }) {
  const [busy, setBusy] = useState<Role | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!roles.length) return null
  const enter = async (role: Role) => {
    setBusy(role)
    setError(null)
    try {
      await demoSignIn(role)
    } catch (e) {
      setError((e as Error).message)
      setBusy(null)
    }
  }
  return (
    <div className="auth__demo">
      <div className="auth__divider">
        <span>or try a demo role</span>
      </div>
      <ErrorNote text={error} />
      <div className="auth__roles">
        {roles.map((r) => (
          <button key={r.role} type="button" className="auth__role" onClick={() => enter(r.role)} disabled={!!busy}>
            <span className="auth__role-name">
              {ROLE_LABEL[r.role]}
              {busy === r.role ? <Glyph icon={LoaderCircle} size={14} className="spin" /> : <Glyph icon={ArrowRight} size={14} />}
            </span>
            <span className="auth__role-text">{ROLE_TEXT[r.role]}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function LoginPage() {
  useLeaveWhenSignedIn()
  const config = useConfig()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signIn(email, password)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const signupHref = `/signup${location.search}`
  return (
    <AuthLayout
      title="Log in to Hooky"
      sub="Welcome back. Your pipelines kept running while you were away."
      footer={
        <>
          New to Hooky?{' '}
          <a href={signupHref} className="link" onClick={go(signupHref)}>
            Create an account
          </a>
        </>
      }
    >
      <form className="auth__form" onSubmit={submit}>
        <ErrorNote text={error} />
        <Field label="Work email">{(id) => <input id={id} className="input" type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Password">{(id) => <PasswordInput id={id} autoComplete="current-password" value={password} onChange={setPassword} />}</Field>
        <Submit busy={busy}>Log in</Submit>
      </form>
      {config && <DemoRoles roles={config.demo} />}
    </AuthLayout>
  )
}

function strength(pw: string, min: number): { score: 0 | 1 | 2 | 3; label: string } {
  if (pw.length < min) return { score: 0, label: `${min - pw.length} more ${min - pw.length === 1 ? 'character' : 'characters'}` }
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(pw)).length
  if (pw.length >= 16 || kinds >= 3) return { score: 3, label: 'Strong password' }
  if (kinds >= 2) return { score: 2, label: 'Good password' }
  return { score: 1, label: 'Long enough. A mix of kinds makes it stronger.' }
}

export function SignupPage() {
  useLeaveWhenSignedIn()
  const config = useConfig()
  const min = config?.minPassword ?? 10
  const [f, setF] = useState({ name: '', workspace: '', email: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const field = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const s = strength(f.password, min)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (f.password.length < min) return setError(`Use a password of ${min} or more characters`)
    setBusy(true)
    setError(null)
    try {
      await signUp(f)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const loginHref = `/login${location.search}`
  return (
    <AuthLayout
      title="Create your workspace"
      sub="Free for 5 pipelines and 1,000 runs each month. No card needed."
      footer={
        <>
          Already have an account?{' '}
          <a href={loginHref} className="link" onClick={go(loginHref)}>
            Log in
          </a>
        </>
      }
    >
      <form className="auth__form" onSubmit={submit}>
        <ErrorNote text={error} />
        <div className="auth__row">
          <Field label="Your name">{(id) => <input id={id} className="input" autoComplete="name" required maxLength={80} autoFocus value={f.name} onChange={field('name')} />}</Field>
          <Field label="Workspace">{(id) => <input id={id} className="input" autoComplete="organization" placeholder="Acme Inc." maxLength={80} value={f.workspace} onChange={field('workspace')} />}</Field>
        </div>
        <Field label="Work email">{(id) => <input id={id} className="input" type="email" autoComplete="email" required value={f.email} onChange={field('email')} />}</Field>
        <Field
          label="Password"
          hint={
            <span className="auth__strength" data-score={s.score}>
              <span className="auth__bars" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              {f.password ? s.label : `At least ${min} characters`}
            </span>
          }
        >
          {(id) => <PasswordInput id={id} autoComplete="new-password" minLength={min} value={f.password} onChange={(v) => setF((x) => ({ ...x, password: v }))} />}
        </Field>
        <Submit busy={busy}>Create account</Submit>
        <p className="auth__legal">
          <Glyph icon={ShieldCheck} size={14} /> You become the admin of the new workspace and can add editors and viewers later.
        </p>
      </form>
    </AuthLayout>
  )
}
