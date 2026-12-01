// Who is signed in, what they may do, and the guards every admin page and API
// route uses. Permissions are re-read from the database on every request, so a
// role change or deactivation takes effect on the person's next click.

import 'server-only'
import { cache } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { NextResponse } from 'next/server'
import { auth } from './auth'
import { createAdminClient } from './supabase'
import { requestMeta, type Actor, type RequestMeta } from './audit'
import { ensureRbac } from './rbacSync'
import { ALL_PERMISSIONS, DEFAULT_GRACE_MINUTES, perm, type PageKey, type PermissionKey } from './permissions'

export { ensureRbac }

export interface CurrentUser {
  id: string
  name: string
  email: string
  handle: string
  roleId: string
  roleKey: string
  roleName: string
  mustChangePassword: boolean
  permissions: PermissionKey[]
}

// ─── Current user ────────────────────────────────────────────────────────────

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth()
  const id = (session?.user as { id?: string } | undefined)?.id
  if (!id) return null
  await ensureRbac()
  const db = createAdminClient()
  const { data: u } = await db.from('admin_users').select('id, name, email, handle, role_id, active, must_change_password').eq('id', id).maybeSingle()
  const user = u as { id: string; name: string; email: string; handle: string; role_id: string; active: boolean; must_change_password: boolean } | null
  if (!user || !user.active) return null
  const [{ data: role }, { data: rp }] = await Promise.all([
    db.from('roles').select('id, key, name').eq('id', user.role_id).maybeSingle(),
    db.from('role_permissions').select('permission_key').eq('role_id', user.role_id),
  ])
  const r = role as { id: string; key: string; name: string } | null
  const held = new Set(((rp ?? []) as { permission_key: string }[]).map((x) => x.permission_key))
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    handle: user.handle,
    roleId: user.role_id,
    roleKey: r?.key ?? '',
    roleName: r?.name ?? 'No role',
    mustChangePassword: !!user.must_change_password,
    permissions: ALL_PERMISSIONS.filter((k) => held.has(k)),
  }
})

export function can(user: CurrentUser | null, p: PermissionKey): boolean {
  return !!user && user.permissions.includes(p)
}

export function canAny(user: CurrentUser | null, ps: PermissionKey[]): boolean {
  return ps.some((p) => can(user, p))
}

// ─── API guard ───────────────────────────────────────────────────────────────

export interface ApiContext {
  user: CurrentUser
  actor: Actor
  meta: RequestMeta
  can: (p: PermissionKey) => boolean
}

export type ApiGuard = { ok: true; ctx: ApiContext } | { ok: false; response: NextResponse }

export function forbidden(message = 'You don’t have permission to do that.'): NextResponse {
  return NextResponse.json({ error: message }, { status: 403 })
}

// `required` may be one permission, a list (any one suffices), or null for
// "signed in is enough". Until a person has replaced their temporary password,
// only the password-change route accepts them.
export async function requireApi(
  required: PermissionKey | PermissionKey[] | null,
  opts: { allowPasswordChange?: boolean } = {},
): Promise<ApiGuard> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (user.mustChangePassword && !opts.allowPasswordChange) {
    return { ok: false, response: forbidden('Choose your own password before making changes.') }
  }
  const list = required === null ? [] : Array.isArray(required) ? required : [required]
  if (list.length && !canAny(user, list)) return { ok: false, response: forbidden() }
  const meta = requestMeta(await headers())
  return {
    ok: true,
    ctx: { user, actor: { id: user.id, name: user.name }, meta, can: (p) => can(user, p) },
  }
}

// ─── Edit grace period ───────────────────────────────────────────────────────

export async function getGraceMinutes(): Promise<number> {
  const db = createAdminClient()
  const { data } = await db.from('settings').select('value').eq('key', 'edit_grace_minutes').maybeSingle()
  const raw = (data as { value: string } | null)?.value
  const n = raw == null || raw === '' ? NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_GRACE_MINUTES
}

// SQLite's datetime('now') has no zone marker; both databases store UTC.
export function parseTimestamp(v: unknown): number {
  if (typeof v !== 'string' || !v) return NaN
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z'
  return Date.parse(iso)
}

// `graceApplies`: the person could have used the grace period (they have Create
// permission and it's switched on), so a refusal should mention it.
export interface EditDecision { allowed: boolean; viaGrace: boolean; graceApplies: boolean }

// May this person edit this record? Yes with the page's Edit permission; or,
// with Create permission, if they created the record themselves within the grace
// period (so they can fix their own mistakes).
export async function checkEdit(
  ctx: ApiContext,
  page: PageKey,
  record: { created_by?: unknown; created_at?: unknown } | null,
): Promise<EditDecision> {
  if (ctx.can(perm(page, 'edit'))) return { allowed: true, viaGrace: false, graceApplies: false }
  if (!record || !ctx.can(perm(page, 'create'))) return { allowed: false, viaGrace: false, graceApplies: false }
  const minutes = await getGraceMinutes()
  if (record.created_by !== ctx.user.id) return { allowed: false, viaGrace: false, graceApplies: minutes > 0 }
  const created = parseTimestamp(record.created_at)
  const within = minutes > 0 && Number.isFinite(created) && Date.now() - created <= minutes * 60_000
  return { allowed: within, viaGrace: within, graceApplies: minutes > 0 }
}

export function editDenied(minutes?: number): NextResponse {
  return forbidden(
    minutes && minutes > 0
      ? `You can only edit your own entries for ${minutes} minutes after creating them. Ask someone with Edit permission to change it.`
      : 'You don’t have permission to edit this.',
  )
}

// ─── Page guard (server components) ──────────────────────────────────────────

export async function requirePage(required: PermissionKey | PermissionKey[] | null): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) redirect('/admin/login')
  if (user.mustChangePassword) redirect('/admin/welcome')
  const list = required === null ? [] : Array.isArray(required) ? required : [required]
  if (list.length && !canAny(user, list)) redirect('/admin/no-access')
  return user
}
