import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { syncExpenseTransaction } from '@/lib/moneyLedger'
import { COMMISSION_CATEGORY } from '@/types'
import { paymentToExpense } from '@/lib/commissions'
import { requireApi, checkEdit, editDenied, getGraceMinutes } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { money, personName } from '@/lib/auditSnapshots'

// Only touch rows that really are commission payments, so this route can't be
// used to rewrite an ordinary expense.
async function loadCommissionPayment(id: string): Promise<Record<string, unknown> | null> {
  const row = await loadRow('expenses', id)
  return row && row.category === COMMISSION_CATEGORY ? row : null
}

async function summaryFor(row: Record<string, unknown>): Promise<string> {
  return `Commission payment to ${await personName(row.payee)}, ${money(row.amount)}`
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi(null)
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadCommissionPayment(id)
  if (!before) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
  const d = await checkEdit(ctx, 'commissions_all', before)
  if (!d.allowed) return editDenied(d.graceApplies ? await getGraceMinutes() : 0)
  const parsed = await paymentToExpense(await req.json().catch(() => null))
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const db = createAdminClient()
  const { error } = await db.from('expenses').update(parsed.row).eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to update the payment.' }, { status: 500 })
  await syncExpenseTransaction(id)
  const after = await loadRow('expenses', id)
  await auditChange(ctx, {
    action: 'update', page: 'commissions_all', entityType: 'expenses', entityId: id,
    summary: await summaryFor(after ?? before), before, after, viaGrace: d.viaGrace,
  })
  return NextResponse.json(after ?? { id })
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('commissions_all.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const before = await loadCommissionPayment(id)
  if (!before) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
  const db = createAdminClient()
  // Same order as deleting an expense: clear the auto ledger row before the expense.
  await db.from('money_transactions').delete().eq('expense_id', id).eq('manual_override', false)
  const { error } = await db.from('expenses').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'Failed to delete the payment.' }, { status: 500 })
  await auditChange(ctx, {
    action: 'delete', page: 'commissions_all', entityType: 'expenses', entityId: id,
    summary: await summaryFor(before), before,
  })
  return NextResponse.json({ success: true })
}
