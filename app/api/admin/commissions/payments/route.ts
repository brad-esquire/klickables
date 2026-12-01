import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase'
import { syncExpenseTransaction } from '@/lib/moneyLedger'
import { paymentToExpense } from '@/lib/commissions'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = paymentToExpense(await req.json().catch(() => null))
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const db = createAdminClient()
  const { data, error } = await db.from('expenses').insert(parsed.row).select().single()
  if (error || !data) return NextResponse.json({ error: 'Failed to save the payment.' }, { status: 500 })
  await syncExpenseTransaction(data.id)
  return NextResponse.json(data, { status: 201 })
}
