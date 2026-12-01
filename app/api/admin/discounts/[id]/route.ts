import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi, checkEdit, editDenied, getGraceMinutes } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi(null)
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('discount_codes', id)
  if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const d = await checkEdit(ctx, 'discounts', before)
  if (!d.allowed) return editDenied(d.graceApplies ? await getGraceMinutes() : 0)
  // Who created the code and its id are not editable.
  const body = await req.json() as Record<string, unknown>
  delete body.id
  delete body.created_by
  const db = createAdminClient()
  const { error } = await db.from('discount_codes').update(body).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  const after = await loadRow('discount_codes', id)
  await auditChange(ctx, {
    action: 'update', page: 'discounts', entityType: 'discount_codes', entityId: id,
    summary: `Discount code ${(after ?? before).code}`, before, after, viaGrace: d.viaGrace,
  })
  return NextResponse.json({ success: true })
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('discounts.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('discount_codes', id)
  const db = createAdminClient()
  const { error } = await db.from('discount_codes').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  if (before) {
    await auditChange(ctx, {
      action: 'delete', page: 'discounts', entityType: 'discount_codes', entityId: id,
      summary: `Discount code ${before.code}`, before,
    })
  }
  return NextResponse.json({ success: true })
}
