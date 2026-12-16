import { useSyncExternalStore } from 'react'
import type { Role } from './roles'

export interface User {
  id: string
  email: string
  name: string
  role: Role
  workspace: { id: string; name: string; plan: string }
}

export type AuthState = { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; user: User }

export interface AuthConfig {
  minPassword: number
  demo: { role: Role; name: string }[]
}

let state: AuthState = { status: 'loading' }
const listeners = new Set<() => void>()

function set(next: AuthState) {
  state = next
  listeners.forEach((l) => l())
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useAuth = () => useSyncExternalStore(subscribe, () => state)
export const subscribeAuth = subscribe
export const getAuth = () => state

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/** Calls the JSON API with the session cookie. A 401 signs the page out. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0)
  }
  if (res.status === 401 && state.status === 'signed-in' && !path.startsWith('/api/auth/')) set({ status: 'signed-out' })
  if (res.status === 204) return undefined as T
  const data = (await res.json().catch(() => null)) as { error?: string } | null
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status})`, res.status)
  return data as T
}

export async function loadSession() {
  try {
    set({ status: 'signed-in', user: await api<User>('/api/auth/me') })
  } catch {
    set({ status: 'signed-out' })
  }
}

export async function signIn(email: string, password: string) {
  set({ status: 'signed-in', user: await api<User>('/api/auth/login', { method: 'POST', body: { email, password } }) })
}

export async function signUp(input: { name: string; workspace: string; email: string; password: string }) {
  set({ status: 'signed-in', user: await api<User>('/api/auth/signup', { method: 'POST', body: input }) })
}

export async function demoSignIn(role: Role) {
  set({ status: 'signed-in', user: await api<User>('/api/auth/demo', { method: 'POST', body: { role } }) })
}

export async function signOut() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
  set({ status: 'signed-out' })
}

let config: Promise<AuthConfig> | null = null
export const authConfig = () => (config ??= api<AuthConfig>('/api/auth/config').catch(() => ({ minPassword: 10, demo: [] })))

/** Only same-site paths inside the app, so a crafted link cannot send people elsewhere. */
export function safeNext(raw: string | null, fallback = '/app'): string {
  return raw && raw.startsWith('/app') && !raw.startsWith('//') && !raw.includes('\\') ? raw : fallback
}

/** Letters of a name for an avatar. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'
