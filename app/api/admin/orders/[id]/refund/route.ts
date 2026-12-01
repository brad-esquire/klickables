import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { getStripe, isLegacyStripePayment, LEGACY_REFUND_MESSAGE } from '@/lib/stripe'
import { syncOrderTransactions } from '@/lib/moneyLedger'
import { requireApi } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { money, shortOrderId } from '@/lib/auditSnapshots'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Refunds move real money, so they need Orders Edit outright (no grace period).
  const g = await requireApi('orders.edit')
  if (!g.ok) return g.response
  const { ctx } = g

  const { id } = await params
  const { amount, note } = await req.json()

  const db = createAdminClient()
  const { data: order } = await db.from('orders').select('id, total, stripe_payment_intent_id, status').eq('id', id).single()
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  if (!order.stripe_payment_intent_id) return NextResponse.json({ error: 'No payment on record' }, { status: 400 })
  if (isLegacyStripePayment(order.stripe_payment_intent_id)) {
    return NextResponse.json({ error: LEGACY_REFUND_MESSAGE, legacyAccount: true }, { status: 409 })
  }

  const refundAmount = typeof amount === 'number' && amount > 0 ? amount : order.total
  if (refundAmount > order.total) return NextResponse.json({ error: 'Refund exceeds order total' }, { status: 400 })

  let stripeRefundId: string
  try {
    const stripe = getStripe()
    const refund = await stripe.refunds.create({
      payment_intent: order.stripe_payment_intent_id,
      amount: Math.round(refundAmount * 100),
    })
    stripeRefundId = refund.id
  } catch (err: unknown) {
    // A PaymentIntent from the previous Stripe account is invisible to the
    // current key, so Stripe reports it as missing rather than as a wrong-account
    // error. Treat that as the legacy case regardless of STRIPE_ACCOUNT_ID.
    if ((err as { code?: string })?.code === 'resource_missing') {
      return NextResponse.json({ error: LEGACY_REFUND_MESSAGE, legacyAccount: true }, { status: 409 })
    }
    const message = err instanceof Error ? err.message : 'Stripe refund failed'
    return NextResponse.json({ error: message }, { status: 400 })
  }

  const { data: ev } = await db.from('payment_events').insert({
    order_id: id,
    type: 'refund_issued',
    amount: refundAmount,
    stripe_id: stripeRefundId,
    note: note || null,
    created_by: ctx.user.id,
  }).select().single()

  // Mark order cancelled if full refund
  const orderBefore = await loadRow('orders', id)
  if (refundAmount >= order.total) {
    await db.from('orders').update({ status: 'cancelled' }).eq('id', id)
  }

  await syncOrderTransactions(id)

  const evRow = ev?.id ? await loadRow('payment_events', ev.id) : null
  await auditChange(ctx, {
    action: 'create', page: 'orders', entityType: 'payment_events', entityId: ev?.id ?? stripeRefundId, ignore: ['order_id'],
    summary: `Refund on order #${shortOrderId(id)}, ${money(refundAmount)}`,
    after: evRow ?? { order_id: id, type: 'refund_issued', amount: refundAmount, stripe_id: stripeRefundId, note: note || null },
  })
  if (refundAmount >= order.total) {
    await auditChange(ctx, {
      action: 'update', page: 'orders', entityType: 'orders', entityId: id,
      summary: `Order #${shortOrderId(id)}`, before: orderBefore, after: await loadRow('orders', id),
    })
  }

  return NextResponse.json({ success: true, refundId: stripeRefundId })
}
