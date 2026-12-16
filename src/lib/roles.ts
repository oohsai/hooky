// What each role may do. The server checks these rules on every request; the
// UI uses the same table to hide or disable what the member cannot do.

export type Role = 'admin' | 'editor' | 'viewer'

export const ROLES: Role[] = ['admin', 'editor', 'viewer']

export type Permission = 'view' | 'edit_pipelines' | 'run_pipelines' | 'manage_members' | 'manage_billing'

const RULES: Record<Role, Permission[]> = {
  admin: ['view', 'edit_pipelines', 'run_pipelines', 'manage_members', 'manage_billing'],
  editor: ['view', 'edit_pipelines', 'run_pipelines'],
  viewer: ['view'],
}

export const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', editor: 'Editor', viewer: 'Viewer' }

export const ROLE_TEXT: Record<Role, string> = {
  admin: 'Everything, with the team and the plan',
  editor: 'Builds, edits and runs pipelines',
  viewer: 'Sees pipelines, runs and logs',
}

export const isRole = (r: unknown): r is Role => typeof r === 'string' && (ROLES as string[]).includes(r)

export const can = (role: Role | null | undefined, p: Permission) => !!role && RULES[role].includes(p)

export const denied = (p: Permission) => `Your role cannot do this (${p.replace(/_/g, ' ')}). Ask an admin.`
