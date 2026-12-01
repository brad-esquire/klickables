import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange } from '@/lib/audit'
import { makeHandle } from '@/lib/people'
import { generateTempPassword } from '@/lib/tempPassword'
import { auditRecord, emailTaken, getUser, isValidEmail, listRoles, listUsers, normalizeEmail } from '@/lib/adminUsers'

export async function GET() {
  const g = await requireApi('users.view')
  if (!g.ok) return g.response
  return NextResponse.json(await listUsers())
}

export async function POST(req: NextRequest) {
  const g = await requireApi('users.create')
  if (!g.ok) return g.response
  const { ctx } = g
  const body = (await req.json().catch(() => null)) as { name?: unknown; email?: unknown; role_id?: unknown } | null
  const name = String(body?.name ?? '').trim()
  const email = normalizeEmail(body?.email)
  const roleId = String(body?.role_id ?? '')

  if (!name) return NextResponse.json({ error: 'Enter their name.' }, { status: 400 })
  if (name.length > 80) return NextResponse.json({ error: 'That name is too long.' }, { status: 400 })
  if (!isValidEmail(email)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  const role = (await listRoles()).find((r) => r.id === roleId)
  if (!role) return NextResponse.json({ error: 'Choose a role.' }, { status: 400 })
  if (await emailTaken(email)) {
    return NextResponse.json({ error: `Someone already signs in with ${email}. Use a different email.` }, { status: 409 })
  }

  const tempPassword = generateTempPassword()
  const db = createAdminClient()
  const { data, error } = await db.from('admin_users').insert({
    name,
    email,
    handle: await makeHandle(name),
    password_hash: await bcrypt.hash(tempPassword, 10),
    role_id: role.id,
    active: true,
    must_change_password: true,
    created_by: ctx.user.id,
  }).select('id').single()
  if (error || !data) return NextResponse.json({ error: 'Failed to create the user. Please try again.' }, { status: 500 })

  const user = await getUser((data as { id: string }).id)
  if (!user) return NextResponse.json({ error: 'Failed to create the user. Please try again.' }, { status: 500 })
  await auditChange(ctx, {
    action: 'create', page: 'users', entityType: 'admin_users', entityId: user.id,
    summary: `User ${user.name}`, after: auditRecord(user), ignore: ['password_hash'],
  })
  // The temporary password is returned this once and never stored in plain text.
  return NextResponse.json({ user, tempPassword }, { status: 201 })
}
