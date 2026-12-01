import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi, forbidden } from '@/lib/rbac'
import { auditChange } from '@/lib/audit'

export async function GET() {
  const g = await requireApi('settings.view')
  if (!g.ok) return g.response
  const db = createAdminClient()
  const { data } = await db.from('settings').select('key, value')
  return NextResponse.json(Object.fromEntries((data ?? []).map((r) => [r.key, r.value])))
}

async function readSettings(keys: string[]): Promise<Record<string, unknown>> {
  const db = createAdminClient()
  const { data } = await db.from('settings').select('key, value').in('key', keys)
  const found = new Map(((data ?? []) as { key: string; value: string | null }[]).map((r) => [r.key, r.value]))
  return Object.fromEntries(keys.map((k) => [k, found.get(k) ?? null]))
}

export async function PUT(req: NextRequest) {
  const g = await requireApi('settings.edit')
  if (!g.ok) return g.response
  const { ctx } = g
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid settings' }, { status: 400 })
  }
  const keys = Object.keys(body)

  // The grace period is an access-control setting, owned by Roles & Permissions.
  if (keys.includes('edit_grace_minutes')) return forbidden('Change the grace period on Roles & Permissions.')
  // The commission rate changes what reps are paid.
  if (keys.includes('commission_rate') && !ctx.can('commissions_all.edit')) {
    return forbidden('You need permission to edit commissions to change the commission rate.')
  }

  const db = createAdminClient()
  const before = await readSettings(keys)
  for (const [key, value] of Object.entries(body)) {
    await db.from('settings').upsert({ key, value: String(value) })
  }
  const after = await readSettings(keys)

  await auditChange(ctx, {
    action: 'update', page: 'settings', entityType: 'settings', entityId: 'settings',
    summary: 'Settings', before, after,
  })

  return NextResponse.json({ success: true })
}
