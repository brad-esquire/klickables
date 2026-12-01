import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi, getGraceMinutes } from '@/lib/rbac'
import { writeAudit } from '@/lib/audit'

// The edit grace period, in minutes (0 turns it off).
export async function PUT(req: NextRequest) {
  const g = await requireApi('roles.edit')
  if (!g.ok) return g.response
  const { ctx } = g
  const body = (await req.json().catch(() => null)) as { minutes?: unknown } | null
  const raw = body?.minutes
  const minutes = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
    return NextResponse.json({ error: 'Enter a whole number of minutes from 0 to 1440 (24 hours).' }, { status: 400 })
  }
  const before = await getGraceMinutes()
  if (before === minutes) return NextResponse.json({ minutes })

  const db = createAdminClient()
  const { error } = await db.from('settings').upsert({ key: 'edit_grace_minutes', value: String(minutes) })
  if (error) return NextResponse.json({ error: 'Failed to save. Please try again.' }, { status: 500 })
  await writeAudit({
    ...ctx, action: 'update', page: 'roles', entityType: 'settings', entityId: 'edit_grace_minutes',
    summary: 'Grace period for fixing mistakes',
    changes: [{ field: 'edit_grace_minutes', label: 'Grace period (minutes)', before, after: minutes }],
  })
  return NextResponse.json({ minutes })
}
