import { LoaderCircle } from 'lucide-react'
import { StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from './app/Editor'
import { Home } from './app/Home'
import { PipelinesPage } from './app/PipelinesPage'
import { RunDetail } from './app/RunDetail'
import { RunsPage } from './app/RunsPage'
import { Shell } from './app/Shell'
import { TeamPage } from './app/TeamPage'
import { Glyph, Toaster } from './app/ui'
import { UsagePage } from './app/UsagePage'
import { LoginPage, SignupPage } from './auth/AuthPages'
import { Landing } from './landing/Landing'
import { getAuth, loadSession, subscribeAuth, useAuth } from './lib/auth'
import { match, navigate, usePath } from './lib/router'
import { setRole } from './lib/store'

// The store checks the same role rules as the API
subscribeAuth(() => {
  const a = getAuth()
  setRole(a.status === 'signed-in' ? a.user.role : null)
})
loadSession()

/** App pages need a session; without one, go to the log-in page and come back after. */
function Gate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  useEffect(() => {
    if (auth.status === 'signed-out') navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
  }, [auth.status])
  if (auth.status !== 'signed-in')
    return (
      <div className="boot" aria-busy>
        <Glyph icon={LoaderCircle} size={20} className="spin" />
      </div>
    )
  return <Shell>{children}</Shell>
}

function Routes() {
  const path = usePath()
  if (path === '/') return <Landing />
  if (path === '/login') return <LoginPage />
  if (path === '/signup') return <SignupPage />
  let m: Record<string, string> | null
  if (path === '/app' || path === '/app/') return <Gate><Home /></Gate>
  if ((m = match('/app/pipelines/:id', path))) return <Gate><Editor key={m.id} id={m.id!} /></Gate>
  if (match('/app/pipelines', path)) return <Gate><PipelinesPage /></Gate>
  if ((m = match('/app/runs/:id', path))) return <Gate><RunDetail key={m.id} id={m.id!} /></Gate>
  if (match('/app/runs', path)) return <Gate><RunsPage /></Gate>
  if (match('/app/team', path)) return <Gate><TeamPage /></Gate>
  if (match('/app/usage', path)) return <Gate><UsagePage /></Gate>
  queueMicrotask(() => navigate(path.startsWith('/app') ? '/app' : '/'))
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Routes />
    <Toaster />
  </StrictMode>,
)
