import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { syncExpenseTransaction } from '@/lib/moneyLedger'
import { paymentToExpense } from '@/lib/commissions'
import { requireApi } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { money, personName } from '@/lib/auditSnapshots'

export async function POST(req: NextRequest) {
  const g = await requireApi('commissions_all.create')
  if (!g.ok) return g.response
  const { ctx } = g
  const parsed = await paymentToExpense(await req.json().catch(() => null))
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const db = createAdminClient()
  const { data, error } = await db.from('expenses').insert({ ...parsed.row, created_by: ctx.user.id }).select().single()
  if (error || !data) return NextResponse.json({ error: 'Failed to save the payment.' }, { status: 500 })
  await syncExpenseTransaction(data.id)
  const after = (await loadRow('expenses', data.id)) ?? data
  await auditChange(ctx, {
    action: 'create', page: 'commissions_all', entityType: 'expenses', entityId: data.id,
    summary: `Commission payment to ${await personName(after.payee)}, ${money(after.amount)}`,
    after,
  })
  return NextResponse.json(data, { status: 201 })
}
