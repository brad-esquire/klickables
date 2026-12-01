import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange, writeAudit } from '@/lib/audit'
import { listRoleDetails } from '@/lib/adminUsers'
import {
  ACTION_LABELS, ALL_PERMISSIONS, LOCKED_ADMIN_PERMISSIONS, PAGES, isPermissionKey, normalizePermissions,
  type Action, type PermissionKey,
} from '@/lib/permissions'

type Params = { params: Promise<{ id: string }> }

function permLabel(key: string): string {
  const [page, action] = key.split('.')
  const p = PAGES.find((x) => x.key === page)
  return `${p?.label ?? page}: ${ACTION_LABELS[action as Action] ?? action}`
}

// Saves a role's whole permission set.
export async function PUT(req: NextRequest, { params }: Params) {
  const g = await requireApi('roles.edit')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const role = (await listRoleDetails()).find((r) => r.id === id)
  if (!role) return NextResponse.json({ error: 'Role not found.' }, { status: 404 })

  const body = (await req.json().catch(() => null)) as { permissions?: unknown } | null
  if (!body || !Array.isArray(body.permissions) || body.permissions.some((k) => typeof k !== 'string')) {
    return NextResponse.json({ error: 'Send the list of permissions.' }, { status: 400 })
  }
  const unknown = (body.permissions as string[]).filter((k) => !isPermissionKey(k))
  if (unknown.length) return NextResponse.json({ error: `Unknown permission: ${unknown.join(', ')}` }, { status: 400 })

  let next = normalizePermissions(body.permissions as string[])
  if (role.key === 'admin') next = normalizePermissions([...next, ...LOCKED_ADMIN_PERMISSIONS])

  const had = new Set(role.permissions)
  const want = new Set<string>(next)
  const added = next.filter((k) => !had.has(k))
  const removed = ALL_PERMISSIONS.filter((k) => had.has(k) && !want.has(k))

  const db = createAdminClient()
  if (removed.length) {
    const { error } = await db.from('role_permissions').delete().eq('role_id', id).in('permission_key', removed)
    if (error) return NextResponse.json({ error: 'Failed to save. Please try again.' }, { status: 500 })
  }
  if (added.length) {
    const { error } = await db.from('role_permissions').insert(added.map((k) => ({ role_id: id, permission_key: k })))
    if (error) return NextResponse.json({ error: 'Failed to save. Please try again.' }, { status: 500 })
  }

  const changes = ALL_PERMISSIONS
    .filter((k) => had.has(k) !== want.has(k))
    .map((k: PermissionKey) => ({ field: k, label: permLabel(k), before: had.has(k) ? 'On' : 'Off', after: want.has(k) ? 'On' : 'Off' }))
  if (changes.length) {
    await writeAudit({
      ...ctx, action: 'update', page: 'roles', entityType: 'roles', entityId: id,
      summary: `${role.name} role permissions`, changes,
    })
  }
  return NextResponse.json({ id, permissions: next, changed: changes.length })
}

// Only custom roles that nobody has (not even deactivated people) can be deleted.
export async function DELETE(_: NextRequest, { params }: Params) {
  const g = await requireApi('roles.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const role = (await listRoleDetails()).find((r) => r.id === id)
  if (!role) return NextResponse.json({ error: 'Role not found.' }, { status: 404 })
  if (role.is_system) return NextResponse.json({ error: 'System roles can’t be deleted.' }, { status: 400 })
  if (role.assigned > 0) {
    return NextResponse.json(
      { error: `${role.assigned === 1 ? '1 person has' : `${role.assigned} people have`} this role (including deactivated people). Give them another role first.` },
      { status: 409 },
    )
  }
  const db = createAdminClient()
  await db.from('role_permissions').delete().eq('role_id', id)
  const { error } = await db.from('roles').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to delete the role. Please try again.' }, { status: 500 })
  await auditChange(ctx, {
    action: 'delete', page: 'roles', entityType: 'roles', entityId: id,
    summary: `${role.name} role`,
    before: { name: role.name, key: role.key, description: role.description, permissions: role.permissions.map(permLabel) },
  })
  return NextResponse.json({ ok: true })
}
