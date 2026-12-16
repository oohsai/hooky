import { ArrowRight } from 'lucide-react'
import type { MouseEvent } from 'react'
import { ACTIONS, SPECS, TRIGGERS } from '../lib/catalog'
import { useAuth } from '../lib/auth'
import { navigate } from '../lib/router'
import { Button, KindTile } from '../app/ui'
import { HeroDemo } from './HeroDemo'

const go = (to: string) => (e: MouseEvent) => {
  e.preventDefault()
  navigate(to)
}

export function Landing() {
  const signedIn = useAuth().status === 'signed-in'
  return (
    <div className="landing">
      <header className="landing__nav">
        <a href="/" className="wordmark" onClick={go('/')}>
          hooky
        </a>
        <nav className="landing__links">
          {signedIn ? (
            <Button variant="primary" onClick={() => navigate('/app')}>
              Open the app
            </Button>
          ) : (
            <>
              <a className="link landing__login" href="/login" onClick={go('/login')}>
                Log in
              </a>
              <Button variant="primary" onClick={() => navigate('/signup')}>
                Start free
              </Button>
            </>
          )}
        </nav>
      </header>

      <section className="landing__hero">
        <h1 className="landing__title">Events in. Actions out.</h1>
        <p className="landing__lede">
          Hooky connects webhooks, schedules, inboxes and feeds to the tools your team uses. Draw the pipeline as a graph. Steps run in parallel and
          join, and every run keeps its logs and timing.
        </p>
        <div className="landing__cta">
          <Button variant="primary" size="lg" onClick={() => navigate(signedIn ? '/app/pipelines' : '/signup')}>
            Build a pipeline
          </Button>
          <a className="link link--arrow" href="/login" onClick={go(signedIn ? '/app/runs' : '/login')}>
            {signedIn ? 'See your runs' : 'Try a demo role'} <ArrowRight size={14} strokeWidth={1.5} absoluteStrokeWidth />
          </a>
        </div>
      </section>

      <div className="landing__stage">
        <HeroDemo />
      </div>

      <section className="landing__grid">
        <div className="landing__col">
          <div className="landing__label">Triggers</div>
          {TRIGGERS.map((k) => (
            <div key={k} className="landing__item">
              <KindTile kind={k} />
              <div>
                <div className="landing__item-name">{SPECS[k].label}</div>
                <div className="landing__item-text">{SPECS[k].blurb}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="landing__col">
          <div className="landing__label">Actions</div>
          {ACTIONS.map((k) => (
            <div key={k} className="landing__item">
              <KindTile kind={k} />
              <div>
                <div className="landing__item-name">{SPECS[k].label}</div>
                <div className="landing__item-text">{SPECS[k].blurb}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="landing__col landing__col--copy">
          <div className="landing__label">Free to start</div>
          <p className="landing__item-text">
            The free plan includes 5 pipelines, 1,000 runs each month and 7 days of logs. Failed requests retry 3 times with backoff before a run fails.
          </p>
        </div>
      </section>
    </div>
  )
}
