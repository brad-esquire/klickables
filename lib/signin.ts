// Email + password sign-in against admin_users, with a lock-out after repeated
// failures and every attempt recorded in the audit log.
//
// Bootstrap: while no accounts exist, the old shared login (ADMIN_EMAIL /
// ADMIN_PASSWORD_HASH) still works once — it creates the first Admin account with
// that email and password. From then on the shared login is just that account.

import 'server-only'
import bcrypt from 'bcryptjs'
import { createAdminClient } from './supabase'
import { ensureRbac } from './rbacSync'
import { writeAudit, requestMeta } from './audit'
import { makeHandle } from './people'

const MAX_FAILURES = 5
const WINDOW_MINUTES = 15

interface UserRow { id: string; name: string; email: string; password_hash: string; active: boolean }

export async function verifySignIn(
  rawEmail: unknown,
  rawPassword: unknown,
  headers: Headers,
): Promise<{ id: string; name: string; email: string } | null> {
  const email = String(rawEmail ?? '').trim().toLowerCase()
  const password = String(rawPassword ?? '')
  if (!email || !password) return null

  await ensureRbac()
  const db = createAdminClient()
  const meta = requestMeta(headers)
  const fail = (userId: string | null, name: string, why: string) =>
    writeAudit({ actor: { id: userId, name }, meta, action: 'sign_in_failed', summary: `${why} for ${email}`, page: 'sign_in', entityType: 'sign_in', entityId: email })

  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()
  const { count } = await db.from('audit_log').select('id', { count: 'exact', head: true })
    .eq('action', 'sign_in_failed').eq('entity_id', email).gte('occurred_at', since)
  if ((count ?? 0) >= MAX_FAILURES) {
    await writeAudit({ actor: { id: null, name: 'Unknown' }, meta, action: 'sign_in_blocked', summary: `Sign-in paused for ${email} after ${MAX_FAILURES} wrong passwords`, page: 'sign_in', entityType: 'sign_in', entityId: email })
    return null
  }

  const { data } = await db.from('admin_users').select('id, name, email, password_hash, active').eq('email', email).maybeSingle()
  let user = data as UserRow | null

  if (!user) {
    user = await bootstrapFirstAdmin(email, password)
    if (!user) { await fail(null, 'Unknown', 'Unknown email or wrong password'); return null }
  } else {
    if (!user.active) { await fail(user.id, user.name, 'Deactivated account'); return null }
    if (!(await bcrypt.compare(password, user.password_hash))) { await fail(user.id, user.name, 'Wrong password'); return null }
  }

  await db.from('admin_users').update({ last_login_at: new Date().toISOString() }).eq('id', user.id)
  await writeAudit({ actor: { id: user.id, name: user.name }, meta, action: 'sign_in', summary: 'Signed in', page: 'sign_in', entityType: 'admin_users', entityId: user.id })
  return { id: user.id, name: user.name, email: user.email }
}

async function bootstrapFirstAdmin(email: string, password: string): Promise<UserRow | null> {
  const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase()
  const envHash = process.env.ADMIN_PASSWORD_HASH
  if (!envEmail || !envHash || email !== envEmail) return null
  const db = createAdminClient()
  const { count } = await db.from('admin_users').select('id', { count: 'exact', head: true })
  if ((count ?? 0) > 0) return null
  if (!(await bcrypt.compare(password, envHash))) return null
  const { data: role } = await db.from('roles').select('id').eq('key', 'admin').single()
  const name = process.env.ADMIN_NAME?.trim() || 'Admin'
  const { data: created } = await db.from('admin_users').insert({
    name,
    email,
    handle: await makeHandle(name),
    password_hash: envHash,
    role_id: (role as { id: string }).id,
    active: true,
    must_change_password: false,
  }).select('id, name, email, password_hash, active').single()
  return (created as UserRow | null) ?? null
}
