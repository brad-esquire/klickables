// Accounting exports: orders/cash received, every expense line, and a P&L summary,
// built from the same sources as the Expenses and Money pages so the numbers agree.
//
// Revenue follows the ledger's rule (lib/moneyLedger.ts): pending and cancelled
// orders are not sales. Expenses are manual expenses + Stripe fees + postage
// (payment_events, as on the Expenses page) + the auto-calculated Venmo/PayPal/etc.
// fees that only exist as ledger rows.

import 'server-only'
import { createAdminClient } from './supabase'
import { PAYMENT_METHODS, type MoneyAccount, type PaymentMethod } from '@/types'
import { getPeople, personLabel } from './people'

export interface DateRange {
  from: string | null // YYYY-MM-DD inclusive
  to: string | null   // YYYY-MM-DD inclusive
}

export interface OrderLine {
  date: string
  orderNumber: string
  customer: string
  email: string
  status: string
  fulfillment: string
  paymentMethod: string
  cashHeldBy: string
  items: string
  itemCount: number
  subtotal: number
  discount: number
  discountCode: string
  shippingCharged: number
  total: number
  refunded: number
  cashReceived: number
  processorFees: number
  netAfterFees: number
}

export interface ExpenseLine {
  date: string
  description: string
  category: string
  paidTo: string
  paidFrom: string
  amount: number
  source: 'Manual entry' | 'Order (automatic)'
  orderNumber: string
}

export interface AccountingSummary {
  orderCount: number
  productSales: number
  discounts: number
  shippingCharged: number
  grossOrders: number
  refunds: number
  netRevenue: number
  expensesByCategory: { category: string; amount: number }[]
  totalExpenses: number
  netProfit: number
  monthly: { month: string; revenue: number; expenses: number; profit: number }[]
}

export interface AccountingData {
  orders: OrderLine[]
  expenses: ExpenseLine[]
  summary: AccountingSummary
}

const round2 = (n: number) => Math.round(n * 100) / 100
const shortId = (id: string) => id.slice(0, 8).toUpperCase()

function inRange(date: string, range: DateRange): boolean {
  if (range.from && date < range.from) return false
  if (range.to && date > range.to) return false
  return true
}

function paymentMethodLabel(method: PaymentMethod | null, other: string | null, stripeIntent: string | null): string {
  // Orders from before payment_method existed were all Stripe checkouts.
  if (!method) return stripeIntent ? 'Credit Card (Stripe)' : 'Unknown'
  if (method === 'other') return other ? `Other (${other})` : 'Other'
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? method
}

const capitalize = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '')

interface OrderRow {
  id: string
  created_at: string
  shipped_at: string | null
  customer_name: string
  email: string
  status: string
  fulfillment_type: string | null
  payment_method: PaymentMethod | null
  payment_method_other: string | null
  stripe_payment_intent_id: string | null
  cash_holder: string | null
  subtotal: number | null
  discount_amount: number | null
  discount_code: string | null
  shipping_cost: number | null
  total: number | null
}

interface ItemRow { order_id: string; product_name: string; variant_label: string | null; quantity: number }
interface EventRow { id: string; order_id: string; type: string; amount: number; note: string | null; paid_from_account_id: string | null; created_at: string }
interface ExpenseRow { id: string; description: string; amount: number; category: string; date: string; paid_from_account_id: string | null; payee: string | null }
interface AutoFeeRow { order_id: string; amount: number; description: string | null; occurred_at: string; from_account_id: string | null }

export async function getAccountingData(range: DateRange): Promise<AccountingData> {
  const db = createAdminClient()
  // The shop's volume is far below Supabase's 1,000-row response cap; if order
  // items or payment events ever approach it, these reads need paginating.
  const [people, ordersRes, itemsRes, eventsRes, expensesRes, autoFeesRes, accountsRes] = await Promise.all([
    getPeople(),
    db.from('orders').select('*'),
    db.from('order_items').select('order_id, product_name, variant_label, quantity'),
    db.from('payment_events').select('id, order_id, type, amount, note, paid_from_account_id, created_at').in('type', ['stripe_fee', 'postage_cost', 'refund_issued']),
    db.from('expenses').select('id, description, amount, category, date, paid_from_account_id, payee'),
    // Auto processor fees (Venmo, PayPal…) are ledger-only: tied to an order but not to a payment event.
    db.from('money_transactions').select('order_id, amount, description, occurred_at, from_account_id, payment_event_id').eq('kind', 'expense').not('order_id', 'is', null),
    db.from('money_accounts').select('*'),
  ])

  const allOrders = (ordersRes.data ?? []) as OrderRow[]
  const items = (itemsRes.data ?? []) as ItemRow[]
  const events = (eventsRes.data ?? []) as EventRow[]
  const manualExpenses = (expensesRes.data ?? []) as ExpenseRow[]
  const autoFees = ((autoFeesRes.data ?? []) as (AutoFeeRow & { payment_event_id: string | null })[]).filter((t) => !t.payment_event_id)
  const accounts = new Map(((accountsRes.data ?? []) as MoneyAccount[]).map((a) => [a.id, a]))
  const ordersById = new Map(allOrders.map((o) => [o.id, o]))
  const accountName = (id: string | null) => (id ? accounts.get(id)?.name ?? '' : '')

  const itemsByOrder = new Map<string, ItemRow[]>()
  for (const it of items) {
    const list = itemsByOrder.get(it.order_id) ?? []
    list.push(it)
    itemsByOrder.set(it.order_id, list)
  }
  const sumBy = (rows: { order_id: string; amount: number }[]) => {
    const m = new Map<string, number>()
    for (const r of rows) m.set(r.order_id, (m.get(r.order_id) ?? 0) + Number(r.amount))
    return m
  }
  const refundsByOrder = sumBy(events.filter((e) => e.type === 'refund_issued'))
  const feesByOrder = sumBy([...events.filter((e) => e.type === 'stripe_fee'), ...autoFees])

  // ---- Orders ----
  const orders: OrderLine[] = allOrders
    .filter((o) => o.status !== 'pending' && o.status !== 'cancelled')
    .filter((o) => inRange(o.created_at.slice(0, 10), range))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((o) => {
      const its = itemsByOrder.get(o.id) ?? []
      const total = Number(o.total ?? 0)
      const refunded = round2(refundsByOrder.get(o.id) ?? 0)
      const fees = round2(feesByOrder.get(o.id) ?? 0)
      const cashReceived = round2(total - refunded)
      return {
        date: o.created_at.slice(0, 10),
        orderNumber: shortId(o.id),
        customer: o.customer_name,
        email: o.email,
        status: capitalize(o.status),
        fulfillment: capitalize(o.fulfillment_type),
        paymentMethod: paymentMethodLabel(o.payment_method, o.payment_method_other, o.stripe_payment_intent_id),
        cashHeldBy: o.payment_method === 'cash' ? personLabel(people, o.cash_holder) : '',
        items: its.map((i) => `${i.quantity}× ${i.product_name.trim()}${i.variant_label?.trim() ? ` (${i.variant_label.trim()})` : ''}`).join('; '),
        itemCount: its.reduce((s, i) => s + Number(i.quantity), 0),
        subtotal: round2(Number(o.subtotal ?? 0)),
        discount: round2(Number(o.discount_amount ?? 0)),
        discountCode: o.discount_code ?? '',
        shippingCharged: round2(Number(o.shipping_cost ?? 0)),
        total: round2(total),
        refunded,
        cashReceived,
        processorFees: fees,
        netAfterFees: round2(cashReceived - fees),
      }
    })

  // ---- Expenses ----
  const expenseLines: ExpenseLine[] = []
  for (const e of manualExpenses) {
    expenseLines.push({
      date: e.date.slice(0, 10),
      description: e.description,
      category: e.category,
      paidTo: e.payee ? personLabel(people, e.payee) : '',
      paidFrom: accountName(e.paid_from_account_id),
      amount: round2(Number(e.amount)),
      source: 'Manual entry',
      orderNumber: '',
    })
  }
  for (const ev of events) {
    if (ev.type === 'refund_issued') continue // a refund reduces revenue; it isn't an expense
    const order = ordersById.get(ev.order_id)
    const isPostage = ev.type === 'postage_cost'
    // Same dating as the Expenses page: postage on the ship date, fees on the order date.
    const date = (isPostage ? order?.shipped_at ?? order?.created_at : order?.created_at) ?? ev.created_at
    expenseLines.push({
      date: date.slice(0, 10),
      description: isPostage ? `${ev.note ?? 'Postage'} postage — Order #${shortId(ev.order_id)}` : `Stripe fee — Order #${shortId(ev.order_id)}`,
      category: isPostage ? 'Postage' : 'Stripe Fee',
      paidTo: '',
      paidFrom: accountName(ev.paid_from_account_id) || (isPostage ? '' : 'Stripe'),
      amount: round2(Number(ev.amount)),
      source: 'Order (automatic)',
      orderNumber: shortId(ev.order_id),
    })
  }
  for (const f of autoFees) {
    expenseLines.push({
      date: f.occurred_at.slice(0, 10),
      description: `${f.description ?? 'Payment processor fee'} — Order #${shortId(f.order_id)}`,
      category: 'Payment Processor Fee',
      paidTo: '',
      paidFrom: accountName(f.from_account_id),
      amount: round2(Number(f.amount)),
      source: 'Order (automatic)',
      orderNumber: shortId(f.order_id),
    })
  }
  const expenses = expenseLines.filter((e) => inRange(e.date, range)).sort((a, b) => a.date.localeCompare(b.date))

  // ---- Summary ----
  const sum = (ns: number[]) => round2(ns.reduce((s, n) => s + n, 0))
  const byCategory = new Map<string, number>()
  for (const e of expenses) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount)
  const netRevenue = sum(orders.map((o) => o.cashReceived))
  const totalExpenses = sum(expenses.map((e) => e.amount))

  const months = new Map<string, { revenue: number; expenses: number }>()
  const bucket = (date: string) => {
    const key = date.slice(0, 7)
    if (!months.has(key)) months.set(key, { revenue: 0, expenses: 0 })
    return months.get(key)!
  }
  for (const o of orders) bucket(o.date).revenue += o.cashReceived
  for (const e of expenses) bucket(e.date).expenses += e.amount

  return {
    orders,
    expenses,
    summary: {
      orderCount: orders.length,
      productSales: sum(orders.map((o) => o.subtotal)),
      discounts: sum(orders.map((o) => o.discount)),
      shippingCharged: sum(orders.map((o) => o.shippingCharged)),
      grossOrders: sum(orders.map((o) => o.total)),
      refunds: sum(orders.map((o) => o.refunded)),
      netRevenue,
      expensesByCategory: [...byCategory.entries()]
        .map(([category, amount]) => ({ category, amount: round2(amount) }))
        .sort((a, b) => b.amount - a.amount),
      totalExpenses,
      netProfit: round2(netRevenue - totalExpenses),
      monthly: [...months.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, m]) => ({ month, revenue: round2(m.revenue), expenses: round2(m.expenses), profit: round2(m.revenue - m.expenses) })),
    },
  }
}

// ---- CSV ----

type Cell = string | number

function csvCell(v: Cell): string {
  if (typeof v === 'number') return (Object.is(v, -0) ? 0 : v).toFixed(2) // money; counts are passed as strings
  // Neutralise spreadsheet formulas in free text (customer names, descriptions).
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(header: string[], rows: Cell[][]): string {
  // BOM so Excel opens the file as UTF-8 (customer names, "×", "—").
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function ordersCsv(data: AccountingData): string {
  return toCsv(
    ['Date', 'Order #', 'Customer', 'Email', 'Status', 'Fulfillment', 'Payment Method', 'Cash Held By', 'Items', 'Item Count',
      'Product Subtotal', 'Discount', 'Discount Code', 'Shipping Charged', 'Order Total', 'Refunded',
      'Cash Received (Total - Refunds)', 'Processor Fees (also in expenses file)', 'Net After Fees'],
    data.orders.map((o) => [o.date, o.orderNumber, o.customer, o.email, o.status, o.fulfillment, o.paymentMethod, o.cashHeldBy, o.items, String(o.itemCount),
      o.subtotal, o.discount, o.discountCode, o.shippingCharged, o.total, o.refunded, o.cashReceived, o.processorFees, o.netAfterFees]),
  )
}

export function expensesCsv(data: AccountingData): string {
  return toCsv(
    ['Date', 'Description', 'Category', 'Paid To', 'Paid From', 'Amount', 'Source', 'Order #'],
    data.expenses.map((e) => [e.date, e.description, e.category, e.paidTo, e.paidFrom, e.amount, e.source, e.orderNumber]),
  )
}

export function summaryCsv(data: AccountingData, range: DateRange): string {
  const s = data.summary
  const rows: Cell[][] = [
    ['Period', 'From', range.from ?? 'All time'],
    ['Period', 'To', range.to ?? 'All time'],
    ['Income', 'Number of orders', String(s.orderCount)],
    ['Income', 'Product sales', s.productSales],
    ['Income', 'Discounts given', -s.discounts],
    ['Income', 'Shipping charged to customers', s.shippingCharged],
    ['Income', 'Gross order totals', s.grossOrders],
    ['Income', 'Refunds', -s.refunds],
    ['Income', 'Net revenue (cash received)', s.netRevenue],
    ...s.expensesByCategory.map((c): Cell[] => ['Expenses', c.category, c.amount]),
    ['Expenses', 'Total expenses', s.totalExpenses],
    ['Profit', 'Net profit (net revenue - total expenses)', s.netProfit],
    ...s.monthly.flatMap((m): Cell[][] => [
      ['Monthly', `${m.month} revenue`, m.revenue],
      ['Monthly', `${m.month} expenses`, m.expenses],
      ['Monthly', `${m.month} profit`, m.profit],
    ]),
    ['Note', 'Processor fees', 'Stripe and other processor fees are counted once, as expenses. The orders file shows them per order for reference only.'],
    ['Note', 'Negative expenses', 'A negative expense amount is a refund received from a supplier.'],
  ]
  return toCsv(['Section', 'Line', 'Amount'], rows)
}
