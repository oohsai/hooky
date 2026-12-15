import type { ActionKind, Config, StepKind, TriggerKind } from './types'

export interface FieldSpec {
  key: string
  label: string
  placeholder?: string
  multiline?: boolean
  options?: string[]
}

export interface StepSpec {
  kind: StepKind
  role: 'trigger' | 'action'
  label: string
  blurb: string
  fields: FieldSpec[]
  defaults: Config
  /** Typical latency range in ms, used by the simulated engine */
  latency: [number, number]
}

export const TRIGGERS: TriggerKind[] = ['webhook', 'cron', 'email_in', 'rss', 'poll']
export const ACTIONS: ActionKind[] = ['http', 'slack', 'discord', 'telegram', 'email', 'webhook_out']

export const SPECS: Record<StepKind, StepSpec> = {
  webhook: {
    kind: 'webhook',
    role: 'trigger',
    label: 'Webhook',
    blurb: 'Runs when a POST arrives',
    fields: [{ key: 'path', label: 'Path', placeholder: '/hooks/orders' }],
    defaults: { path: '/hooks/new' },
    latency: [5, 20],
  },
  cron: {
    kind: 'cron',
    role: 'trigger',
    label: 'Schedule',
    blurb: 'Runs on a cron schedule',
    fields: [
      { key: 'expr', label: 'Cron expression', placeholder: '0 9 * * 1-5' },
      { key: 'tz', label: 'Time zone', placeholder: 'UTC' },
    ],
    defaults: { expr: '0 9 * * 1-5', tz: 'UTC' },
    latency: [2, 8],
  },
  email_in: {
    kind: 'email_in',
    role: 'trigger',
    label: 'Inbound email',
    blurb: 'Runs when mail reaches an address',
    fields: [{ key: 'address', label: 'Address', placeholder: 'support@in.hooky.dev' }],
    defaults: { address: 'inbox-7f3a@in.hooky.dev' },
    latency: [10, 40],
  },
  rss: {
    kind: 'rss',
    role: 'trigger',
    label: 'RSS feed',
    blurb: 'Runs for each new item',
    fields: [
      { key: 'url', label: 'Feed URL', placeholder: 'https://example.com/feed.xml' },
      { key: 'every', label: 'Check every', options: ['5 min', '15 min', '1 hour'] },
    ],
    defaults: { url: 'https://status.example.com/feed.xml', every: '15 min' },
    latency: [120, 400],
  },
  poll: {
    kind: 'poll',
    role: 'trigger',
    label: 'API poll',
    blurb: 'Runs when a response changes',
    fields: [
      { key: 'url', label: 'URL', placeholder: 'https://api.example.com/items' },
      { key: 'every', label: 'Check every', options: ['1 min', '5 min', '15 min'] },
    ],
    defaults: { url: 'https://api.example.com/items', every: '5 min' },
    latency: [80, 300],
  },
  http: {
    kind: 'http',
    role: 'action',
    label: 'HTTP request',
    blurb: 'Call any API',
    fields: [
      { key: 'method', label: 'Method', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'url', label: 'URL', placeholder: 'https://api.example.com' },
      { key: 'body', label: 'Body', placeholder: '{ "id": "{{trigger.id}}" }', multiline: true },
    ],
    defaults: { method: 'POST', url: 'https://api.example.com/v1/events', body: '' },
    latency: [180, 900],
  },
  slack: {
    kind: 'slack',
    role: 'action',
    label: 'Slack message',
    blurb: 'Post to a channel',
    fields: [
      { key: 'channel', label: 'Channel', placeholder: '#alerts' },
      { key: 'text', label: 'Message', placeholder: 'New order {{trigger.id}}', multiline: true },
    ],
    defaults: { channel: '#alerts', text: 'New event: {{trigger.id}}' },
    latency: [220, 600],
  },
  discord: {
    kind: 'discord',
    role: 'action',
    label: 'Discord message',
    blurb: 'Post through a Discord webhook',
    fields: [
      { key: 'webhook', label: 'Webhook URL', placeholder: 'https://discord.com/api/webhooks/…' },
      { key: 'text', label: 'Message', multiline: true },
    ],
    defaults: { webhook: 'https://discord.com/api/webhooks/…', text: 'New event: {{trigger.id}}' },
    latency: [200, 550],
  },
  telegram: {
    kind: 'telegram',
    role: 'action',
    label: 'Telegram message',
    blurb: 'Send through a bot',
    fields: [
      { key: 'chat', label: 'Chat ID', placeholder: '-1001234567' },
      { key: 'text', label: 'Message', multiline: true },
    ],
    defaults: { chat: '-1001234567', text: 'New event: {{trigger.id}}' },
    latency: [240, 700],
  },
  email: {
    kind: 'email',
    role: 'action',
    label: 'Send email',
    blurb: 'Send a message to an inbox',
    fields: [
      { key: 'to', label: 'To', placeholder: 'ops@example.com' },
      { key: 'subject', label: 'Subject' },
      { key: 'body', label: 'Body', multiline: true },
    ],
    defaults: { to: 'ops@example.com', subject: 'Hooky: {{trigger.id}}', body: '' },
    latency: [300, 800],
  },
  webhook_out: {
    kind: 'webhook_out',
    role: 'action',
    label: 'Outbound webhook',
    blurb: 'Forward the payload',
    fields: [{ key: 'url', label: 'URL', placeholder: 'https://example.com/hook' }],
    defaults: { url: 'https://example.com/hook' },
    latency: [150, 500],
  },
}
