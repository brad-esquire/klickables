import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { syncExpenseTransaction } from '@/lib/moneyLedger'
import { requireApi, checkEdit, editDenied, getGraceMinutes } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { money } from '@/lib/auditSnapshots'
import { COMMISSION_CATEGORY } from '@/types'

const COMMISSION_ONLY = 'Commission payments are managed on the Commissions page.'

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi(null)
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('expenses', id)
  if (!before) return NextResponse.json({ error: 'Expense not found' }, { status: 404 })
  const { description, amount, category, date, paid_from_account_id } = await req.json()
  // Commission payments go through the Commissions page (its own permissions),
  // in both directions.
  if (before.category === COMMISSION_CATEGORY || category === COMMISSION_CATEGORY) {
    return NextResponse.json({ error: COMMISSION_ONLY }, { status: 400 })
  }
  const d = await checkEdit(ctx, 'expenses', before)
  if (!d.allowed) return editDenied(d.graceApplies ? await getGraceMinutes() : 0)
  // Negative amounts are allowed — that's how a refund is logged against a category.
  const amt = Number(amount)
  if (!description?.trim() || !Number.isFinite(amt) || amt === 0 || !date) {
    return NextResponse.json({ error: 'Invalid expense data' }, { status: 400 })
  }
  const db = createAdminClient()
  const { error } = await db.from('expenses').update({
    description: description.trim(),
    amount: amt,
    category: category || 'Other',
    date,
    paid_from_account_id: paid_from_account_id || null,
  }).eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to update' }, { status: 500 })
  await syncExpenseTransaction(id)
  const after = await loadRow('expenses', id)
  await auditChange(ctx, {
    action: 'update', page: 'expenses', entityType: 'expenses', entityId: id,
    summary: `Expense: ${(after ?? before).description}, ${money((after ?? before).amount)}`,
    before, after, viaGrace: d.viaGrace,
  })
  return NextResponse.json(after)
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('expenses.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadRow('expenses', id)
  if (before?.category === COMMISSION_CATEGORY) {
    return NextResponse.json({ error: COMMISSION_ONLY }, { status: 400 })
  }
  const db = createAdminClient()
  // Remove any auto-managed ledger row first; the FK would null it out and orphan it otherwise.
  await db.from('money_transactions').delete().eq('expense_id', id).eq('manual_override', false)
  const { error } = await db.from('expenses').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to delete' }, { status: 500 })
  if (before) {
    await auditChange(ctx, {
      action: 'delete', page: 'expenses', entityType: 'expenses', entityId: id,
      summary: `Expense: ${before.description}, ${money(before.amount)}`, before,
    })
  }
  return NextResponse.json({ success: true })
}
