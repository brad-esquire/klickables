import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { syncExpenseTransaction } from '@/lib/moneyLedger'
import { requireApi } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { money } from '@/lib/auditSnapshots'
import { COMMISSION_CATEGORY } from '@/types'

export async function GET() {
  const g = await requireApi('expenses.view')
  if (!g.ok) return g.response
  const db = createAdminClient()
  const { data } = await db.from('expenses').select('*').order('date', { ascending: false })
  return NextResponse.json(data ?? [])
}

export async function POST(req: NextRequest) {
  const g = await requireApi('expenses.create')
  if (!g.ok) return g.response
  const { ctx } = g
  const { description, amount, category, date, paid_from_account_id } = await req.json()
  // Commission payments go through the Commissions page (its own permissions).
  if (category === COMMISSION_CATEGORY) {
    return NextResponse.json({ error: 'Commission payments are managed on the Commissions page.' }, { status: 400 })
  }
  // Negative amounts are allowed — that's how a refund is logged against a category.
  const amt = Number(amount)
  if (!description?.trim() || !Number.isFinite(amt) || amt === 0 || !date) {
    return NextResponse.json({ error: 'Invalid expense data' }, { status: 400 })
  }
  const db = createAdminClient()
  const { data, error } = await db.from('expenses').insert({
    description: description.trim(),
    amount: amt,
    category: category || 'Other',
    date,
    paid_from_account_id: paid_from_account_id || null,
    created_by: ctx.user.id,
  }).select().single()
  if (error) return NextResponse.json({ error: 'Failed to save' }, { status: 500 })
  await syncExpenseTransaction(data.id)
  const after = (await loadRow('expenses', data.id)) ?? data
  await auditChange(ctx, {
    action: 'create', page: 'expenses', entityType: 'expenses', entityId: data.id,
    summary: `Expense: ${after.description}, ${money(after.amount)}`, after,
  })
  return NextResponse.json(data, { status: 201 })
}
