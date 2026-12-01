import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi, checkEdit, editDenied, getGraceMinutes } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { ledgerSummary } from '@/lib/auditSnapshots'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi(null)
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('money_transactions', id)
  if (!before) return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
  const d = await checkEdit(ctx, 'money', before)
  if (!d.allowed) return editDenied(d.graceApplies ? await getGraceMinutes() : 0)
  const body = await req.json() as Record<string, unknown>
  const update: Record<string, unknown> = { manual_override: true }
  if (body.amount !== undefined) {
    const amt = Number(body.amount)
    if (!amt || amt <= 0) return NextResponse.json({ error: 'Amount must be positive' }, { status: 400 })
    update.amount = amt
  }
  if (typeof body.occurred_at === 'string') update.occurred_at = body.occurred_at
  if (body.from_account_id !== undefined) update.from_account_id = body.from_account_id || null
  if (body.to_account_id   !== undefined) update.to_account_id   = body.to_account_id   || null
  if (typeof body.description === 'string' || body.description === null) update.description = body.description ? String(body.description).trim() : null
  if (typeof body.notes === 'string' || body.notes === null) update.notes = body.notes ? String(body.notes).trim() : null

  const db = createAdminClient()
  const { error } = await db.from('money_transactions').update(update).eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to update transaction' }, { status: 500 })
  const after = await loadRow('money_transactions', id)
  await auditChange(ctx, {
    action: 'update', page: 'money', entityType: 'money_transactions', entityId: id,
    summary: ledgerSummary(after ?? before), before, after, ignore: ['manual_override'], viaGrace: d.viaGrace,
  })
  return NextResponse.json(after)
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('money.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('money_transactions', id)
  const db = createAdminClient()
  const { error } = await db.from('money_transactions').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to delete transaction' }, { status: 500 })
  if (before) {
    await auditChange(ctx, {
      action: 'delete', page: 'money', entityType: 'money_transactions', entityId: id,
      summary: ledgerSummary(before), before, ignore: ['manual_override'],
    })
  }
  return NextResponse.json({ success: true })
}
