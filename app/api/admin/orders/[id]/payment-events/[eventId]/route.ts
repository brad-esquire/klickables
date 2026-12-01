import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { syncOrderTransactions } from '@/lib/moneyLedger'
import { requireApi, checkEdit, editDenied, getGraceMinutes } from '@/lib/rbac'
import { auditChange } from '@/lib/audit'
import { money, paymentEventLabel, shortOrderId } from '@/lib/auditSnapshots'

async function loadEvent(orderId: string, eventId: string): Promise<Record<string, unknown> | null> {
  const db = createAdminClient()
  const { data } = await db.from('payment_events').select('*').eq('id', eventId).eq('order_id', orderId).maybeSingle()
  return (data as Record<string, unknown> | null) ?? null
}

function summaryFor(orderId: string, ev: Record<string, unknown>): string {
  return `${paymentEventLabel(ev.type)} on order #${shortOrderId(orderId)}, ${money(ev.amount)}`
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; eventId: string }> }) {
  const g = await requireApi(null)
  if (!g.ok) return g.response
  const { ctx } = g
  const { id, eventId } = await params
  const before = await loadEvent(id, eventId)
  if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const d = await checkEdit(ctx, 'orders', before)
  if (!d.allowed) return editDenied(d.graceApplies ? await getGraceMinutes() : 0)
  const body = await req.json() as Record<string, unknown>
  const update: Record<string, unknown> = {}
  if (body.amount !== undefined) {
    const amt = Number(body.amount)
    if (!amt || amt <= 0) return NextResponse.json({ error: 'Amount must be positive' }, { status: 400 })
    update.amount = amt
  }
  if (typeof body.note === 'string' || body.note === null) update.note = body.note || null
  if (body.paid_from_account_id !== undefined) update.paid_from_account_id = body.paid_from_account_id || null

  const db = createAdminClient()
  const { error } = await db.from('payment_events').update(update).eq('id', eventId).eq('order_id', id)
  if (error) return NextResponse.json({ error: 'Failed to update' }, { status: 500 })
  await syncOrderTransactions(id)
  const after = await loadEvent(id, eventId)
  await auditChange(ctx, {
    action: 'update', page: 'orders', entityType: 'payment_events', entityId: eventId, ignore: ['order_id'],
    summary: summaryFor(id, after ?? before), before, after, viaGrace: d.viaGrace,
  })
  return NextResponse.json({ success: true })
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string; eventId: string }> }) {
  const g = await requireApi('orders.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id, eventId } = await params
  const before = await loadEvent(id, eventId)
  const db = createAdminClient()
  // Remove the auto-managed ledger row first (FK is SET NULL otherwise → orphans).
  await db.from('money_transactions').delete().eq('payment_event_id', eventId).eq('manual_override', false)
  await db.from('payment_events').delete().eq('id', eventId).eq('order_id', id)
  await syncOrderTransactions(id)
  if (before) {
    await auditChange(ctx, {
      action: 'delete', page: 'orders', entityType: 'payment_events', entityId: eventId, ignore: ['order_id'],
      summary: summaryFor(id, before), before,
    })
  }
  return NextResponse.json({ success: true })
}
