import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { sendShippedNotification } from '@/lib/email'
import { stripe } from '@/lib/stripe'
import { syncOrderTransactions } from '@/lib/moneyLedger'
import type Stripe from 'stripe'
import { requireApi, checkEdit, editDenied, getGraceMinutes, type ApiContext } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'
import { isKnownPerson } from '@/lib/people'
import { orderSnapshot, shortOrderId, money } from '@/lib/auditSnapshots'

async function validSalesReps(reps: unknown): Promise<boolean> {
  if (!Array.isArray(reps)) return false
  for (const r of reps) if (typeof r !== 'string' || !(await isKnownPerson(r, true))) return false
  return true
}

// Every change to an order (full edit, notes, status, postage, fees) is an
// order edit: Orders Edit permission, or the creator within the grace period.
async function guardOrderEdit(id: string) {
  const g = await requireApi(null)
  if (!g.ok) return { ok: false as const, response: g.response }
  const order = await loadRow('orders', id)
  if (!order) return { ok: false as const, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  const d = await checkEdit(g.ctx, 'orders', order)
  if (!d.allowed) return { ok: false as const, response: editDenied(d.graceApplies ? await getGraceMinutes() : 0) }
  return { ok: true as const, ctx: g.ctx, viaGrace: d.viaGrace }
}

async function auditOrderUpdate(ctx: ApiContext, id: string, before: Record<string, unknown> | null, viaGrace: boolean) {
  await auditChange(ctx, {
    action: 'update', page: 'orders', entityType: 'orders', entityId: id,
    summary: `Order #${shortOrderId(id)}`, before, after: await orderSnapshot(id), viaGrace,
  })
}

async function auditEventCreate(ctx: ApiContext, orderId: string, eventId: string | undefined, label: string, viaGrace: boolean) {
  if (!eventId) return
  const after = await loadRow('payment_events', eventId)
  if (!after) return
  await auditChange(ctx, {
    action: 'create', page: 'orders', entityType: 'payment_events', entityId: eventId, ignore: ['order_id'],
    summary: `${label} on order #${shortOrderId(orderId)}, ${money(after.amount)}`, after, viaGrace,
  })
}

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('orders.view')
  if (!g.ok) return g.response
  const { id } = await params
  const db = createAdminClient()
  const { data } = await db.from('orders').select('*, order_items(*)').eq('id', id).single()
  return data ? NextResponse.json(data) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const guard = await guardOrderEdit(id)
  if (!guard.ok) return guard.response
  const { ctx, viaGrace } = guard
  const body = await req.json()
  const { customer_name, email, fulfillment_type, shipping_address, pickup_location, status, subtotal, shipping_cost, discount_amount, total, discount_code, line_items, payment_method, payment_method_other, cash_holder, sales_reps } = body

  if (!customer_name || !['pending', 'paid', 'fulfilled', 'cancelled', 'shipped', 'out_for_delivery'].includes(status) || total < 0) {
    return NextResponse.json({ error: 'Invalid order data' }, { status: 400 })
  }
  if (!line_items?.length) {
    return NextResponse.json({ error: 'At least one line item is required' }, { status: 400 })
  }

  const VALID_PAYMENT_METHODS = ['stripe', 'cash', 'venmo', 'paypal', 'zelle', 'other']
  if (payment_method != null && payment_method !== '' && !VALID_PAYMENT_METHODS.includes(payment_method)) {
    return NextResponse.json({ error: 'Invalid payment method' }, { status: 400 })
  }
  if (cash_holder != null && cash_holder !== '' && (typeof cash_holder !== 'string' || !(await isKnownPerson(cash_holder, false)))) {
    return NextResponse.json({ error: 'Invalid cash holder' }, { status: 400 })
  }
  if (sales_reps != null && !(await validSalesReps(sales_reps))) {
    return NextResponse.json({ error: 'Invalid sales reps' }, { status: 400 })
  }

  const db = createAdminClient()

  const orderUpdate: Record<string, unknown> = {
    customer_name, email: email ?? '', fulfillment_type, shipping_address,
    pickup_location: pickup_location ?? null, status,
    subtotal, shipping_cost, discount_amount, total,
    discount_code: discount_code ?? null,
    payment_method: payment_method || null,
    payment_method_other: payment_method === 'other' ? (payment_method_other?.trim() || null) : null,
    cash_holder: (payment_method === 'cash' || payment_method === 'other') ? (cash_holder || null) : null,
    sales_reps: Array.isArray(sales_reps) ? sales_reps : [],
  }
  if (status === 'fulfilled') orderUpdate.fulfilled_at = new Date().toISOString()

  const before = await orderSnapshot(id)
  await db.from('orders').update(orderUpdate).eq('id', id)
  await db.from('order_items').delete().eq('order_id', id)
  const { error: itemsError } = await db.from('order_items').insert(
    line_items.map((item: Record<string, unknown>) => ({ ...item, order_id: id }))
  )
  if (itemsError) {
    // The order row (and the removal of its old items) already happened; record it.
    await auditOrderUpdate(ctx, id, before, viaGrace)
    return NextResponse.json({ error: 'Failed to save items' }, { status: 400 })
  }

  await syncOrderTransactions(id)
  await auditOrderUpdate(ctx, id, before, viaGrace)

  return NextResponse.json({ success: true })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const guard = await guardOrderEdit(id)
  if (!guard.ok) return guard.response
  const { ctx, viaGrace } = guard
  const body = await req.json()
  const { status, paymentNote, trackingNumber, shippingCarrier, postageCost, notes, action } = body
  const db = createAdminClient()

  if (action === 'add_postage') {
    const { postageCost, shippingCarrier, paidFromAccountId } = body
    if (!postageCost || postageCost <= 0) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }
    const { data: ev } = await db.from('payment_events').insert({
      order_id: id,
      type: 'postage_cost',
      amount: postageCost,
      stripe_id: null,
      note: shippingCarrier ?? 'USPS',
      paid_from_account_id: paidFromAccountId || null,
      created_by: ctx.user.id,
    }).select().single()
    await syncOrderTransactions(id)
    await auditEventCreate(ctx, id, ev?.id, 'Postage', viaGrace)
    return NextResponse.json({ success: true })
  }

  if (action === 'fetch_stripe_fee') {
    const { data: order } = await db.from('orders').select('stripe_payment_intent_id, total').eq('id', id).single()
    if (!order?.stripe_payment_intent_id) {
      return NextResponse.json({ error: 'No Stripe payment on this order' }, { status: 400 })
    }
    const { data: existing } = await db.from('payment_events').select('id').eq('order_id', id).eq('type', 'stripe_fee').maybeSingle()
    if (existing) {
      return NextResponse.json({ error: 'Fee already recorded' }, { status: 409 })
    }
    const pi = await stripe.paymentIntents.retrieve(order.stripe_payment_intent_id, {
      expand: ['latest_charge.balance_transaction'],
    })
    const charge = pi.latest_charge as Stripe.Charge
    const balanceTx = charge?.balance_transaction as Stripe.BalanceTransaction
    if (!balanceTx || balanceTx.fee <= 0) {
      return NextResponse.json({ error: 'No fee found on this payment' }, { status: 404 })
    }
    const feePercent = ((balanceTx.fee / balanceTx.amount) * 100).toFixed(2)
    const { data: ev } = await db.from('payment_events').insert({
      order_id: id,
      type: 'stripe_fee',
      amount: balanceTx.fee / 100,
      stripe_id: balanceTx.id,
      note: `${feePercent}% — net $${(balanceTx.net / 100).toFixed(2)}`,
      created_at: new Date(balanceTx.created * 1000).toISOString(),
      created_by: ctx.user.id,
    }).select().single()
    await syncOrderTransactions(id)
    await auditEventCreate(ctx, id, ev?.id, 'Stripe fee', viaGrace)
    return NextResponse.json({ success: true })
  }

  if (notes !== undefined) {
    const before = await orderSnapshot(id)
    await db.from('orders').update({ notes: notes || null }).eq('id', id)
    await auditOrderUpdate(ctx, id, before, viaGrace)
    return NextResponse.json({ success: true })
  }

  const before = await orderSnapshot(id)

  const update: Record<string, unknown> = { status }
  if (status === 'fulfilled') update.fulfilled_at = new Date().toISOString()
  if (status === 'shipped') {
    update.shipped_at = new Date().toISOString()
    if (trackingNumber) update.tracking_number = trackingNumber
    if (shippingCarrier) update.shipping_carrier = shippingCarrier
  }

  await db.from('orders').update(update).eq('id', id)

  if (status === 'paid') {
    const { data: order } = await db.from('orders').select('total').eq('id', id).single()
    await db.from('payment_events').insert({
      order_id: id,
      type: 'payment_captured',
      amount: order?.total ?? 0,
      stripe_id: null,
      note: paymentNote ?? 'Cash',
      created_by: ctx.user.id,
    })
  }

  let postageEventId: string | undefined

  if (status === 'shipped') {
    if (postageCost && postageCost > 0) {
      const { data: ev } = await db.from('payment_events').insert({
        order_id: id,
        type: 'postage_cost',
        amount: postageCost,
        stripe_id: null,
        note: shippingCarrier ?? 'USPS',
        created_by: ctx.user.id,
      }).select().single()
      postageEventId = ev?.id
    }
    if (trackingNumber) {
      const { data: order } = await db.from('orders').select('*').eq('id', id).single()
      if (order) {
        await sendShippedNotification(order, trackingNumber, shippingCarrier ?? 'USPS').catch(() => {})
      }
    }
  }

  await syncOrderTransactions(id)
  await auditOrderUpdate(ctx, id, before, viaGrace)
  await auditEventCreate(ctx, id, postageEventId, 'Postage', viaGrace)

  return NextResponse.json({ success: true })
}

export async function DELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireApi('orders.delete')
  if (!g.ok) return g.response
  const { ctx } = g
  const { id } = await params
  const db = createAdminClient()
  const before = await orderSnapshot(id)
  // Remove ledger rows tied to this order first — the FK is SET NULL, so they'd
  // otherwise become orphan rows with no source. Manual entries also go since
  // their referent is being deleted.
  await db.from('money_transactions').delete().eq('order_id', id)
  // order_items and payment_events cascade via FK ON DELETE CASCADE
  const { error } = await db.from('orders').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (before) {
    await auditChange(ctx, {
      action: 'delete', page: 'orders', entityType: 'orders', entityId: id,
      summary: `Order #${shortOrderId(id)}`, before,
    })
  }
  return NextResponse.json({ success: true })
}
