import { NextResponse } from 'next/server'
import { requireApi } from '@/lib/rbac'
import { createAdminClient } from '@/lib/supabase'
import { syncOrderTransactions, syncExpenseTransaction } from '@/lib/moneyLedger'

// One-shot resync. Walks every order and every expense with a paid_from_account_id
// and re-derives the ledger rows for them. Safe to run repeatedly — it preserves
// any rows where manual_override = true. The ledger rows it writes are derived
// from orders and expenses, so (like every other ledger sync) it isn't audited.
export async function POST() {
  const g = await requireApi('money.edit')
  if (!g.ok) return g.response

  const db = createAdminClient()
  const [{ data: orders }, { data: expenses }] = await Promise.all([
    db.from('orders').select('id'),
    db.from('expenses').select('id').not('paid_from_account_id', 'is', null),
  ])

  let orderCount = 0
  for (const o of (orders ?? []) as { id: string }[]) {
    await syncOrderTransactions(o.id)
    orderCount += 1
  }

  let expenseCount = 0
  for (const e of (expenses ?? []) as { id: string }[]) {
    await syncExpenseTransaction(e.id)
    expenseCount += 1
  }

  return NextResponse.json({ orders: orderCount, expenses: expenseCount })
}
