import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { syncOrderTransactions } from '@/lib/moneyLedger'
import { requireApi } from '@/lib/rbac'
import { auditChange } from '@/lib/audit'
import { isKnownPerson } from '@/lib/people'
import { orderSnapshot, shortOrderId } from '@/lib/auditSnapshots'

async function validSalesReps(reps: unknown): Promise<boolean> {
  if (!Array.isArray(reps)) return false
  for (const r of reps) if (typeof r !== 'string' || !(await isKnownPerson(r, true))) return false
  return true
}

export async function GET() {
  const g = await requireApi('orders.view')
  if (!g.ok) return g.response
  const db = createAdminClient()
  const { data } = await db.from('orders').select('*').order('created_at', { ascending: false })
  return NextResponse.json(data ?? [])
}

export async function POST(req: NextRequest) {
  const g = await requireApi('orders.create')
  if (!g.ok) return g.response
  const { ctx } = g

  const body = await req.json()
  const {
    customer_name, email, fulfillment_type, shipping_address, pickup_location,
    status, subtotal, shipping_cost, discount_amount, total,
    discount_code, payment_note, line_items,
    payment_method, payment_method_other, cash_holder, sales_reps,
  } = body

  const VALID_PAYMENT_METHODS = ['stripe', 'cash', 'venmo', 'paypal', 'zelle', 'other']

  if (payment_method != null && !VALID_PAYMENT_METHODS.includes(payment_method)) {
    return NextResponse.json({ error: 'Invalid payment method' }, { status: 400 })
  }
  if (cash_holder != null && (typeof cash_holder !== 'string' || !(await isKnownPerson(cash_holder, false)))) {
    return NextResponse.json({ error: 'Invalid cash holder' }, { status: 400 })
  }
  if (sales_reps != null && !(await validSalesReps(sales_reps))) {
    return NextResponse.json({ error: 'Invalid sales reps' }, { status: 400 })
  }

  // Server-side validation
  if (!customer_name?.trim()) {
    return NextResponse.json({ error: 'Customer name is required' }, { status: 400 })
  }
  if (!Array.isArray(line_items) || line_items.length === 0) {
    return NextResponse.json({ error: 'At least one line item is required' }, { status: 400 })
  }
  for (const item of line_items) {
    if (!item.product_id || !item.variant_id || item.quantity < 1 || item.unit_price < 0) {
      return NextResponse.json({ error: 'Invalid line item data' }, { status: 400 })
    }
  }
  if (!['pending', 'paid'].includes(status)) {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
  }
  if (total < 0) {
    return NextResponse.json({ error: 'Total cannot be negative' }, { status: 400 })
  }

  const db = createAdminClient()

  // Insert order
  const { data: order, error: orderError } = await db.from('orders').insert({
    stripe_payment_intent_id: null,
    email: email?.trim() ?? '',
    customer_name: customer_name.trim(),
    shipping_address,
    fulfillment_type,
    pickup_location: pickup_location || null,
    status,
    subtotal,
    shipping_cost,
    discount_amount,
    total,
    discount_code: discount_code || null,
    payment_method: payment_method ?? null,
    payment_method_other: payment_method === 'other' ? (payment_method_other?.trim() || null) : null,
    cash_holder: (payment_method === 'cash' || payment_method === 'other') ? (cash_holder ?? null) : null,
    sales_reps: Array.isArray(sales_reps) ? sales_reps : [],
    created_by: ctx.user.id,
  }).select().single()

  if (orderError || !order) {
    return NextResponse.json({ error: orderError?.message ?? 'Failed to create order' }, { status: 400 })
  }

  // Insert order items
  const { error: itemsError } = await db.from('order_items').insert(
    line_items.map((item: { product_id: string; variant_id: string; product_name: string; variant_label: string | null; quantity: number; unit_price: number }) => ({
      order_id: order.id,
      product_id: item.product_id,
      variant_id: item.variant_id,
      product_name: item.product_name,
      variant_label: item.variant_label ?? null,
      quantity: item.quantity,
      unit_price: item.unit_price,
    }))
  )

  if (itemsError) {
    await db.from('orders').delete().eq('id', order.id)
    return NextResponse.json({ error: itemsError.message }, { status: 400 })
  }

  // Record payment event if paid
  if (status === 'paid') {
    const methodLabel: Record<string, string> = {
      stripe: 'Credit Card (Stripe)', cash: 'Cash', venmo: 'Venmo',
      paypal: 'PayPal', zelle: 'Zelle',
    }
    const note = payment_method === 'other'
      ? (payment_method_other?.trim() || 'Other')
      : (payment_method ? methodLabel[payment_method] ?? null : (payment_note || null))
    await db.from('payment_events').insert({
      order_id: order.id,
      type: 'payment_captured',
      amount: total,
      stripe_id: null,
      note,
      created_by: ctx.user.id,
    })
  }

  await syncOrderTransactions(order.id)

  await auditChange(ctx, {
    action: 'create', page: 'orders', entityType: 'orders', entityId: order.id,
    summary: `Order #${shortOrderId(order.id)}`,
    after: (await orderSnapshot(order.id)) ?? order,
  })

  return NextResponse.json({ id: order.id }, { status: 201 })
}
