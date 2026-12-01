import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase'
import { syncExpenseTransaction } from '@/lib/moneyLedger'
import { COMMISSION_CATEGORY } from '@/types'
import { paymentToExpense } from '@/lib/commissions'

// Only touch rows that really are commission payments, so this route can't be
// used to rewrite an ordinary expense.
async function isCommissionPayment(id: string): Promise<boolean> {
  const db = createAdminClient()
  const { data } = await db.from('expenses').select('category').eq('id', id).maybeSingle()
  return data?.category === COMMISSION_CATEGORY
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  if (!(await isCommissionPayment(id))) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
  const parsed = paymentToExpense(await req.json().catch(() => null))
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const db = createAdminClient()
  const { data, error } = await db.from('expenses').update(parsed.row).eq('id', id).select().single()
  if (error) return NextResponse.json({ error: 'Failed to update the payment.' }, { status: 500 })
  await syncExpenseTransaction(id)
  return NextResponse.json(data ?? { id })
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  if (!(await isCommissionPayment(id))) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
  const db = createAdminClient()
  // Same order as deleting an expense: clear the auto ledger row before the expense.
  await db.from('money_transactions').delete().eq('expense_id', id).eq('manual_override', false)
  await db.from('expenses').delete().eq('id', id)
  return NextResponse.json({ success: true })
}
