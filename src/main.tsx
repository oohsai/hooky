import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from './app/Editor'
import { PipelinesPage } from './app/PipelinesPage'
import { RunDetail } from './app/RunDetail'
import { RunsPage } from './app/RunsPage'
import { Shell } from './app/Shell'
import { Toaster } from './app/ui'
import { UsagePage } from './app/UsagePage'
import { Landing } from './landing/Landing'
import { match, navigate, usePath } from './lib/router'

function Routes() {
  const path = usePath()
  if (path === '/') return <Landing />
  let m: Record<string, string> | null
  if ((m = match('/app/pipelines/:id', path))) return <Shell><Editor key={m.id} id={m.id!} /></Shell>
  if (match('/app/pipelines', path)) return <Shell><PipelinesPage /></Shell>
  if ((m = match('/app/runs/:id', path))) return <Shell><RunDetail key={m.id} id={m.id!} /></Shell>
  if (match('/app/runs', path)) return <Shell><RunsPage /></Shell>
  if (match('/app/usage', path)) return <Shell><UsagePage /></Shell>
  queueMicrotask(() => navigate(path.startsWith('/app') ? '/app/pipelines' : '/'))
  return null
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Routes />
    <Toaster />
  </StrictMode>,
)
