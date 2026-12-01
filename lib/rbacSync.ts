// Keeps the permissions table and the two system roles in step with
// lib/permissions.ts. Kept apart from lib/rbac.ts so sign-in (lib/auth.ts) can use
// it without importing rbac, which itself imports auth.

import 'server-only'
import { createAdminClient } from './supabase'
import { LOCKED_ADMIN_PERMISSIONS, PAGES, SYSTEM_ROLES, defaultPermissions, perm } from './permissions'

// Runs once per server instance.
let syncing: Promise<void> | null = null

export function ensureRbac(): Promise<void> {
  if (!syncing) {
    syncing = syncRbac().catch((err) => {
      syncing = null // retry on the next request
      throw err
    })
  }
  return syncing
}

async function syncRbac(): Promise<void> {
  const db = createAdminClient()
  let order = 0
  const rows = PAGES.flatMap((p) => p.actions.map((a) => ({ key: perm(p.key, a), page: p.key, action: a, sort_order: order++ })))
  const { data: existing } = await db.from('permissions').select('key')
  const have = new Set(((existing ?? []) as { key: string }[]).map((r) => r.key))
  const missing = rows.filter((r) => !have.has(r.key))
  if (missing.length) await db.from('permissions').insert(missing)

  for (const role of SYSTEM_ROLES) {
    const { data: found } = await db.from('roles').select('id').eq('key', role.key).maybeSingle()
    let roleId = (found as { id: string } | null)?.id
    if (!roleId) {
      const { data: created } = await db.from('roles').insert({ ...role, is_system: true }).select('id').single()
      roleId = (created as { id: string } | null)?.id
      if (roleId) {
        await db.from('role_permissions').insert(defaultPermissions(role.key).map((k) => ({ role_id: roleId, permission_key: k })))
      }
    } else if (role.key === 'admin') {
      // New permissions added to the catalogue go to Admin automatically, and the
      // lock-out guard permissions are always restored.
      const { data: rp } = await db.from('role_permissions').select('permission_key').eq('role_id', roleId)
      const held = new Set(((rp ?? []) as { permission_key: string }[]).map((r) => r.permission_key))
      const add = [...missing.map((m) => m.key), ...LOCKED_ADMIN_PERMISSIONS].filter((k, i, a) => !held.has(k) && a.indexOf(k) === i)
      if (add.length) await db.from('role_permissions').insert(add.map((k) => ({ role_id: roleId, permission_key: k })))
    }
  }
}
