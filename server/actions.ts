// Runs one action step against the outside world. Hooky only orchestrates
// external tools: every action is an outbound HTTP call, never user code.

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { Step } from '../src/lib/types'

export interface Context {
  trigger: unknown
  steps: Record<string, unknown>
}

export interface Outcome {
  ok: boolean
  /** Worth another attempt: network errors, timeouts, 5xx and 429 */
  retryable: boolean
  output?: unknown
  error?: string
  logs: { level: 'info' | 'warn' | 'error'; text: string }[]
}

export interface ActionEnv {
  SLACK_WEBHOOK_URL?: string
  TELEGRAM_BOT_TOKEN?: string
  RESEND_API_KEY?: string
  EMAIL_FROM?: string
  /** Tests and local development only: lets actions call localhost */
  allowPrivateNetwork?: boolean
  timeoutMs?: number
}

const MAX_BODY = 64 * 1024
const MAX_REDIRECTS = 3

function get(obj: unknown, path: string[]): unknown {
  let cur = obj
  for (const k of path) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[k]
  }
  return cur
}

/** Replaces {{trigger.a.b}} and {{steps.<id>.body.c}} with values from the run. */
export function render(template: string, ctx: Context): string {
  return template.replace(/\{\{\s*([\w$-]+(?:\.[\w$-]+)*)\s*\}\}/g, (_, path: string) => {
    const v = get(ctx, path.split('.'))
    if (v === undefined || v === null) return ''
    return typeof v === 'object' ? JSON.stringify(v) : String(v)
  })
}

// ---------- SSRF guard ----------

function v4Private(ip: string) {
  const [a, b] = ip.split('.').map(Number) as [number, number]
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return v4Private(ip)
  const v6 = ip.toLowerCase()
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return v4Private(mapped[1]!)
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6)
}

export class BlockedError extends Error {}

async function assertPublic(url: URL, env: ActionEnv) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedError(`Only http and https URLs are allowed, not ${url.protocol}`)
  if (env.allowPrivateNetwork) return
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address)
  const bad = addrs.find(isPrivateAddress)
  if (bad) throw new BlockedError(`${url.hostname} resolves to a private address (${bad}), which actions may not call`)
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < MAX_BODY) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  await reader.cancel().catch(() => {})
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BODY))
}

/** fetch with the SSRF check on every hop, a timeout and a capped body. */
export async function safeFetch(raw: string, init: RequestInit, env: ActionEnv) {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new BlockedError(`Not a valid URL: ${raw || '(empty)'}`)
  }
  for (let hop = 0; ; hop++) {
    await assertPublic(url, env)
    const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(env.timeoutMs ?? 15_000) })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= MAX_REDIRECTS) throw new BlockedError('Too many redirects')
      url = new URL(location, url)
      continue
    }
    const text = await readCapped(res)
    let body: unknown = text
    try {
      body = JSON.parse(text)
    } catch {}
    return { status: res.status, body }
  }
}

// ---------- Actions ----------

type Request = { url: string; method: string; headers?: Record<string, string>; body?: string; describe: string }

function plan(step: Step, ctx: Context, env: ActionEnv): Request | string {
  const c = step.config
  const text = (k: string) => render(c[k] ?? '', ctx)
  const asJson = (v: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) })
  switch (step.kind) {
    case 'http': {
      const method = (c.method || 'POST').toUpperCase()
      const body = method === 'GET' || method === 'HEAD' ? '' : text('body')
      let isJson = false
      try {
        JSON.parse(body)
        isJson = body.trim() !== ''
      } catch {}
      const url = text('url')
      return { url, method, body: body || undefined, headers: isJson ? { 'content-type': 'application/json' } : undefined, describe: `${method} ${url}` }
    }
    case 'webhook_out':
      return { url: text('url'), method: 'POST', ...asJson(ctx.trigger), describe: `POST ${text('url')}` }
    case 'discord':
      if (!c.webhook || c.webhook.includes('…')) return 'Add the Discord webhook URL to this step.'
      return { url: c.webhook, method: 'POST', ...asJson({ content: text('text') }), describe: 'POST Discord webhook' }
    case 'slack':
      if (!env.SLACK_WEBHOOK_URL) return 'Slack is not connected. Set SLACK_WEBHOOK_URL.'
      return { url: env.SLACK_WEBHOOK_URL, method: 'POST', ...asJson({ text: text('text'), channel: c.channel }), describe: `Slack message to ${c.channel}` }
    case 'telegram':
      if (!env.TELEGRAM_BOT_TOKEN) return 'Telegram is not connected. Set TELEGRAM_BOT_TOKEN.'
      return {
        url: `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        method: 'POST',
        ...asJson({ chat_id: text('chat'), text: text('text') }),
        describe: `Telegram sendMessage chat=${text('chat')}`,
      }
    case 'email':
      if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return 'Email is not configured. Set RESEND_API_KEY and EMAIL_FROM.'
      return {
        url: 'https://api.resend.com/emails',
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.RESEND_API_KEY}` },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: text('to'), subject: text('subject'), text: text('body') }),
        describe: `Email to ${text('to')}`,
      }
    default:
      return `${step.kind} is a trigger, not an action.`
  }
}

/** Removes credential values from text that goes into logs. */
export function redact(text: string, env: ActionEnv) {
  let out = text
  for (const secret of [env.TELEGRAM_BOT_TOKEN, env.RESEND_API_KEY, env.SLACK_WEBHOOK_URL]) if (secret) out = out.split(secret).join('[redacted]')
  return out
}

export async function execute(step: Step, ctx: Context, env: ActionEnv): Promise<Outcome> {
  const req = plan(step, ctx, env)
  if (typeof req === 'string') return { ok: false, retryable: false, error: req, logs: [{ level: 'error', text: req }] }
  const logs: Outcome['logs'] = [{ level: 'info', text: redact(req.describe, env) }]
  const started = performance.now()
  try {
    const res = await safeFetch(req.url, { method: req.method, headers: req.headers, body: req.body }, env)
    const ms = Math.round(performance.now() - started)
    if (res.status >= 200 && res.status < 300) {
      logs.push({ level: 'info', text: `${res.status} in ${ms} ms` })
      return { ok: true, retryable: false, output: res, logs }
    }
    const retryable = res.status >= 500 || res.status === 429
    const error = `HTTP ${res.status} after ${ms} ms`
    logs.push({ level: retryable ? 'warn' : 'error', text: error })
    return { ok: false, retryable, error, output: res, logs }
  } catch (e) {
    const blocked = e instanceof BlockedError
    const error = redact(e instanceof Error ? (e.name === 'TimeoutError' ? 'Request timed out' : e.message) : String(e), env)
    logs.push({ level: blocked ? 'error' : 'warn', text: error })
    return { ok: false, retryable: !blocked, error, logs }
  }
}
