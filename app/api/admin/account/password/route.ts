import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { writeAudit } from '@/lib/audit'

const MIN_LENGTH = 10

function bad(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status })
}

// Changes the signed-in person's own password. Someone still on a temporary
// password doesn't need to type it again (they've just signed in with it).
export async function POST(req: NextRequest) {
  const g = await requireApi(null, { allowPasswordChange: true })
  if (!g.ok) return g.response
  const { ctx } = g
  const body = (await req.json().catch(() => null)) as { currentPassword?: unknown; newPassword?: unknown } | null
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : ''
  const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : ''

  if (newPassword.length < MIN_LENGTH) return bad(`Use at least ${MIN_LENGTH} characters.`)
  if (newPassword.length > 200) return bad('That password is too long.')

  const db = createAdminClient()
  const { data } = await db.from('admin_users').select('password_hash, must_change_password').eq('id', ctx.user.id).maybeSingle()
  const row = data as { password_hash: string; must_change_password: boolean } | null
  if (!row) return bad('Account not found.', 404)
  const temporary = !!row.must_change_password

  if (!temporary) {
    if (!currentPassword) return bad('Enter your current password.')
    if (!(await bcrypt.compare(currentPassword, row.password_hash))) return bad('Your current password is wrong.', 403)
  }
  if (await bcrypt.compare(newPassword, row.password_hash)) {
    return bad(temporary ? 'It can’t be the temporary password. Choose your own.' : 'Choose a password different from your current one.')
  }

  const { error } = await db.from('admin_users')
    .update({ password_hash: await bcrypt.hash(newPassword, 10), must_change_password: false })
    .eq('id', ctx.user.id)
  if (error) return bad('Failed to save your password. Please try again.', 500)
  await writeAudit({
    ...ctx, action: 'password_change', page: 'users', entityType: 'admin_users', entityId: ctx.user.id,
    summary: temporary ? 'Chose their own password (replacing the temporary one)' : 'Changed their password',
  })
  return NextResponse.json({ ok: true })
}
