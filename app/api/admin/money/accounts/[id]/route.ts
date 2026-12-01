import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi, checkEdit, editDenied, getGraceMinutes } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi(null)
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('money_accounts', id)
  if (!before) return NextResponse.json({ error: 'Account not found' }, { status: 404 })
  const d = await checkEdit(ctx, 'money', before)
  if (!d.allowed) return editDenied(d.graceApplies ? await getGraceMinutes() : 0)
  const body = await req.json() as Record<string, unknown>
  const update: Record<string, unknown> = {}
  if (typeof body.name === 'string') update.name = body.name.trim()
  if (typeof body.holder === 'string' || body.holder === null) update.holder = body.holder ? String(body.holder).trim() : null
  if (body.default_fee_rate !== undefined) update.default_fee_rate = Number(body.default_fee_rate) || 0
  if (body.default_fee_fixed !== undefined) update.default_fee_fixed = Number(body.default_fee_fixed) || 0
  if (typeof body.archived === 'boolean') update.archived = body.archived
  if (body.sort_order !== undefined) update.sort_order = Number(body.sort_order) || 0
  const db = createAdminClient()
  const { error } = await db.from('money_accounts').update(update).eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to update account' }, { status: 500 })
  const after = await loadRow('money_accounts', id)
  await auditChange(ctx, {
    action: 'update', page: 'money', entityType: 'money_accounts', entityId: id,
    summary: `Money account: ${(after ?? before).name}`, before, after, viaGrace: d.viaGrace,
  })
  return NextResponse.json(after)
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('money.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const db = createAdminClient()
  const { count } = await db
    .from('money_transactions')
    .select('id', { count: 'exact', head: true })
    .or(`from_account_id.eq.${id},to_account_id.eq.${id}`)
  if ((count ?? 0) > 0) {
    return NextResponse.json({ error: 'Account has transactions — archive instead of deleting' }, { status: 400 })
  }
  const before = await loadRow('money_accounts', id)
  const { error } = await db.from('money_accounts').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 })
  if (before) {
    await auditChange(ctx, {
      action: 'delete', page: 'money', entityType: 'money_accounts', entityId: id,
      summary: `Money account: ${before.name}`, before,
    })
  }
  return NextResponse.json({ success: true })
}
