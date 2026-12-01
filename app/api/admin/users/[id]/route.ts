import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange, writeAudit } from '@/lib/audit'
import { generateTempPassword } from '@/lib/tempPassword'
import {
  activeAdminIds, auditRecord, emailTaken, getUser, isValidEmail, listRoles, normalizeEmail, type AdminUserRow,
} from '@/lib/adminUsers'

type Params = { params: Promise<{ id: string }> }

function bad(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status })
}

// There must always be someone left who can manage users and roles.
async function wouldRemoveLastAdmin(target: AdminUserRow, next: { roleKey: string; active: boolean }): Promise<boolean> {
  const isAdminNow = target.active && target.role_key === 'admin'
  const staysAdmin = next.active && next.roleKey === 'admin'
  if (!isAdminNow || staysAdmin) return false
  return (await activeAdminIds()).filter((id) => id !== target.id).length === 0
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return bad('Invalid request.')
  const { id } = await params

  if (body.action === 'reset_password') return resetPassword(id)

  const g = await requireApi('users.edit')
  if (!g.ok) return g.response
  const { ctx } = g
  const before = await getUser(id)
  if (!before) return bad('User not found.', 404)

  const update: Record<string, unknown> = {}
  let nextRoleKey = before.role_key
  let nextActive = before.active

  if ('name' in body) {
    const name = String(body.name ?? '').trim()
    if (!name) return bad('Enter their name.')
    if (name.length > 80) return bad('That name is too long.')
    if (name !== before.name) update.name = name
  }
  if ('email' in body) {
    const email = normalizeEmail(body.email)
    if (!isValidEmail(email)) return bad('Enter a valid email address.')
    if (email !== before.email) {
      if (await emailTaken(email, id)) return bad(`Someone already signs in with ${email}. Use a different email.`, 409)
      update.email = email
    }
  }
  if ('role_id' in body) {
    const role = (await listRoles()).find((r) => r.id === String(body.role_id ?? ''))
    if (!role) return bad('Choose a role.')
    if (role.id !== before.role_id) {
      if (id === ctx.user.id) return bad('You can’t change your own role. Ask another Admin.', 403)
      update.role_id = role.id
      nextRoleKey = role.key
    }
  }
  if ('active' in body) {
    if (typeof body.active !== 'boolean') return bad('Invalid status.')
    if (body.active !== before.active) {
      if (!body.active && id === ctx.user.id) return bad('You can’t deactivate yourself.', 403)
      update.active = body.active
      nextActive = body.active
    }
  }
  if (Object.keys(update).length === 0) return NextResponse.json(before)
  if (await wouldRemoveLastAdmin(before, { roleKey: nextRoleKey, active: nextActive })) {
    return bad('There must always be at least one active Admin. Make someone else an Admin first.', 409)
  }

  const db = createAdminClient()
  const { error } = await db.from('admin_users').update(update).eq('id', id)
  if (error) return bad('Failed to save. Please try again.', 500)
  const after = (await getUser(id)) ?? before
  await auditChange(ctx, {
    action: 'update', page: 'users', entityType: 'admin_users', entityId: id,
    summary: `User ${after.name}`, before: auditRecord(before), after: auditRecord(after), ignore: ['password_hash'],
  })
  return NextResponse.json(after)
}

async function resetPassword(id: string): Promise<NextResponse> {
  const g = await requireApi('users.edit')
  if (!g.ok) return g.response
  const { ctx } = g
  const user = await getUser(id)
  if (!user) return bad('User not found.', 404)
  if (!user.active) return bad('Reactivate this user before resetting their password.')

  const tempPassword = generateTempPassword()
  const db = createAdminClient()
  const { error } = await db.from('admin_users')
    .update({ password_hash: await bcrypt.hash(tempPassword, 10), must_change_password: true })
    .eq('id', id)
  if (error) return bad('Failed to reset the password. Please try again.', 500)
  await writeAudit({
    ...ctx, action: 'update', page: 'users', entityType: 'admin_users', entityId: id,
    summary: `Password reset for ${user.name}`,
    changes: [{ field: 'password', label: 'Password', before: null, after: 'Reset (temporary password issued)' }],
  })
  return NextResponse.json({ user: (await getUser(id)) ?? user, tempPassword })
}

// "Deleting" a person deactivates them, so their history stays attached to their name.
export async function DELETE(_: NextRequest, { params }: Params) {
  const g = await requireApi('users.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await getUser(id)
  if (!before) return bad('User not found.', 404)
  if (id === ctx.user.id) return bad('You can’t deactivate yourself.', 403)
  if (!before.active) return NextResponse.json(before)
  if (await wouldRemoveLastAdmin(before, { roleKey: before.role_key, active: false })) {
    return bad('There must always be at least one active Admin. Make someone else an Admin first.', 409)
  }

  const db = createAdminClient()
  const { error } = await db.from('admin_users').update({ active: false }).eq('id', id)
  if (error) return bad('Failed to deactivate. Please try again.', 500)
  const after = (await getUser(id)) ?? { ...before, active: false }
  await auditChange(ctx, {
    action: 'update', page: 'users', entityType: 'admin_users', entityId: id,
    summary: `Deactivated ${after.name}`, before: auditRecord(before), after: auditRecord(after), ignore: ['password_hash'],
  })
  return NextResponse.json(after)
}
