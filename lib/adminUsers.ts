// Shared bits for the Users page and its API routes.

import 'server-only'
import { createAdminClient } from './supabase'

export interface AdminUserRow {
  id: string
  name: string
  email: string
  handle: string
  role_id: string
  role_name: string
  role_key: string
  active: boolean
  must_change_password: boolean
  last_login_at: string | null
  created_at: string
}

export interface RoleOption { id: string; key: string; name: string }

const USER_COLS = 'id, name, email, handle, role_id, active, must_change_password, last_login_at, created_at'

export async function listRoles(): Promise<RoleOption[]> {
  const db = createAdminClient()
  const { data } = await db.from('roles').select('id, key, name, sort_order').order('sort_order')
  return ((data ?? []) as (RoleOption & { sort_order: number })[])
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map(({ id, key, name }) => ({ id, key, name }))
}

function shape(u: Record<string, unknown>, roles: RoleOption[]): AdminUserRow {
  const role = roles.find((r) => r.id === u.role_id)
  return {
    id: String(u.id),
    name: String(u.name),
    email: String(u.email),
    handle: String(u.handle),
    role_id: String(u.role_id),
    role_name: role?.name ?? 'No role',
    role_key: role?.key ?? '',
    active: !!u.active,
    must_change_password: !!u.must_change_password,
    last_login_at: (u.last_login_at as string | null) ?? null,
    created_at: String(u.created_at ?? ''),
  }
}

// Active people first, then by name.
export async function listUsers(): Promise<AdminUserRow[]> {
  const db = createAdminClient()
  const [{ data }, roles] = await Promise.all([db.from('admin_users').select(USER_COLS).order('name'), listRoles()])
  return ((data ?? []) as Record<string, unknown>[])
    .map((u) => shape(u, roles))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
}

export async function getUser(id: string): Promise<AdminUserRow | null> {
  const db = createAdminClient()
  const [{ data }, roles] = await Promise.all([db.from('admin_users').select(USER_COLS).eq('id', id).maybeSingle(), listRoles()])
  return data ? shape(data as Record<string, unknown>, roles) : null
}

// The fields shown in the Audit Log for a user, with the role as its name.
export function auditRecord(u: AdminUserRow): Record<string, unknown> {
  return {
    name: u.name,
    email: u.email,
    handle: u.handle,
    role_id: u.role_name,
    active: u.active,
    must_change_password: u.must_change_password,
  }
}

export async function activeAdminIds(): Promise<string[]> {
  const db = createAdminClient()
  const { data: role } = await db.from('roles').select('id').eq('key', 'admin').maybeSingle()
  const roleId = (role as { id: string } | null)?.id
  if (!roleId) return []
  const { data } = await db.from('admin_users').select('id, active').eq('role_id', roleId)
  return ((data ?? []) as { id: string; active: boolean }[]).filter((u) => !!u.active).map((u) => u.id)
}

export function normalizeEmail(v: unknown): string {
  return String(v ?? '').trim().toLowerCase()
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export async function emailTaken(email: string, exceptId?: string): Promise<boolean> {
  const db = createAdminClient()
  const { data } = await db.from('admin_users').select('id').eq('email', email)
  return ((data ?? []) as { id: string }[]).some((r) => r.id !== exceptId)
}

// ─── Roles ───────────────────────────────────────────────────────────────────

export interface RoleDetail {
  id: string
  key: string
  name: string
  description: string | null
  is_system: boolean
  permissions: string[]
  people: string[] // names of active people with this role
  assigned: number // everyone with this role, including deactivated people
}

export async function listRoleDetails(): Promise<RoleDetail[]> {
  const db = createAdminClient()
  const [{ data: roles }, { data: rp }, { data: users }] = await Promise.all([
    db.from('roles').select('id, key, name, description, is_system, sort_order'),
    db.from('role_permissions').select('role_id, permission_key'),
    db.from('admin_users').select('name, role_id, active'),
  ])
  const perms = (rp ?? []) as { role_id: string; permission_key: string }[]
  const people = (users ?? []) as { name: string; role_id: string; active: boolean }[]
  return ((roles ?? []) as (Omit<RoleDetail, 'permissions' | 'people' | 'assigned'> & { sort_order: number })[])
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      description: r.description ?? null,
      is_system: !!r.is_system,
      permissions: perms.filter((p) => p.role_id === r.id).map((p) => p.permission_key),
      people: people.filter((u) => u.role_id === r.id && !!u.active).map((u) => u.name).sort((a, b) => a.localeCompare(b)),
      assigned: people.filter((u) => u.role_id === r.id).length,
    }))
}
