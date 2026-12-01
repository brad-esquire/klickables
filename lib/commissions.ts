// Sales-rep commissions.
//
// Earned: each paid order (not pending/cancelled) has a commissionable base of
// product subtotal − discount − refunds (never below zero; shipping is excluded).
// The base is split evenly across every rep listed on the order — the same split
// the order page and dashboard show — and each commissionable rep earns the
// configured rate on their share. A 'website' share earns nothing.
//
// Paid: commission payments are expenses in COMMISSION_CATEGORY with `payee` set
// to the rep, so they flow into the Expenses page, the Money ledger and the
// Accounting exports like any other expense.

import 'server-only'
import { createAdminClient } from './supabase'
import { COMMISSION_CATEGORY, COMMISSION_REPS, DEFAULT_COMMISSION_RATE, type MoneyAccount } from '@/types'

export interface CommissionOrder {
  id: string
  orderNumber: string
  date: string
  customer: string
  productSales: number // the order's commissionable base
  sharePercent: number // this rep's share of the order, e.g. 100 or 50
  credited: number
  commission: number
}

export interface RepCommission {
  rep: string
  name: string
  orderCount: number
  sales: number
  earned: number
  paid: number
  owed: number
  orders: CommissionOrder[]
}

export interface CommissionPayment {
  id: string
  rep: string
  repName: string
  amount: number
  date: string
  note: string
  paidFromAccountId: string | null
  paidFromName: string
}

export interface CommissionData {
  ratePercent: number
  reps: RepCommission[]
  payments: CommissionPayment[]
  uncommissioned: { orderCount: number; sales: number }
  accounts: { id: string; label: string }[]
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function repName(rep: string): string {
  return COMMISSION_REPS.find((r) => r.value === rep)?.label ?? rep
}

// The expense description carries the note so it reads well on the Expenses page
// and in exports; noteFromDescription recovers it for editing.
export function commissionDescription(rep: string, note: string): string {
  const base = `Commission — ${repName(rep)}`
  return note ? `${base} (${note})` : base
}

export function noteFromDescription(rep: string, description: string): string {
  const prefix = `Commission — ${repName(rep)} (`
  return description.startsWith(prefix) && description.endsWith(')') ? description.slice(prefix.length, -1) : ''
}

const PAYMENT_DATE = /^\d{4}-\d{2}-\d{2}$/

// Turns a commission-payment request body into an expenses row, or an error message.
export function paymentToExpense(body: unknown): { row: Record<string, unknown> } | { error: string } {
  const { rep, amount, date, note, paid_from_account_id } = (body ?? {}) as Record<string, unknown>
  if (typeof rep !== 'string' || !COMMISSION_REPS.some((r) => r.value === rep)) return { error: 'Choose who was paid.' }
  const amt = Math.round(Number(amount) * 100) / 100
  if (!Number.isFinite(amt) || amt <= 0) return { error: 'Enter an amount greater than zero.' }
  if (typeof date !== 'string' || !PAYMENT_DATE.test(date)) return { error: 'Enter the payment date.' }
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 200) : ''
  return {
    row: {
      description: commissionDescription(rep, cleanNote),
      amount: amt,
      category: COMMISSION_CATEGORY,
      date,
      payee: rep,
      paid_from_account_id: typeof paid_from_account_id === 'string' && paid_from_account_id ? paid_from_account_id : null,
    },
  }
}

export async function getCommissionRate(): Promise<number> {
  const db = createAdminClient()
  const { data } = await db.from('settings').select('value').eq('key', 'commission_rate').maybeSingle()
  const n = Number(data?.value)
  return Number.isFinite(n) && n >= 0 && n <= 100 && data?.value != null && data.value !== '' ? n : DEFAULT_COMMISSION_RATE
}

interface OrderRow {
  id: string
  created_at: string
  customer_name: string
  status: string
  subtotal: number | null
  discount_amount: number | null
  sales_reps: string[] | null
}

export async function getCommissionData(): Promise<CommissionData> {
  const db = createAdminClient()
  const [ratePercent, ordersRes, refundsRes, paymentsRes, accountsRes] = await Promise.all([
    getCommissionRate(),
    db.from('orders').select('id, created_at, customer_name, status, subtotal, discount_amount, sales_reps'),
    db.from('payment_events').select('order_id, amount').eq('type', 'refund_issued'),
    db.from('expenses').select('id, amount, date, description, payee, paid_from_account_id').eq('category', COMMISSION_CATEGORY),
    db.from('money_accounts').select('*'),
  ])
  const rate = ratePercent / 100

  const refunds = new Map<string, number>()
  for (const r of (refundsRes.data ?? []) as { order_id: string; amount: number }[]) {
    refunds.set(r.order_id, (refunds.get(r.order_id) ?? 0) + Number(r.amount))
  }

  const byRep = new Map<string, RepCommission>(
    COMMISSION_REPS.map((r) => [r.value, { rep: r.value, name: r.label, orderCount: 0, sales: 0, earned: 0, paid: 0, owed: 0, orders: [] }]),
  )
  const uncommissioned = { orderCount: 0, sales: 0 }

  const orders = ((ordersRes.data ?? []) as OrderRow[])
    .filter((o) => o.status !== 'pending' && o.status !== 'cancelled')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  for (const o of orders) {
    const base = Math.max(0, round2(Number(o.subtotal ?? 0) - Number(o.discount_amount ?? 0) - (refunds.get(o.id) ?? 0)))
    const reps = (o.sales_reps ?? []).filter(Boolean)
    const commissionable = reps.filter((r) => byRep.has(r))
    if (commissionable.length === 0) {
      uncommissioned.orderCount += 1
      uncommissioned.sales += base
      continue
    }
    // A non-commissionable rep on a shared order (i.e. 'website') takes its share uncommissioned.
    const share = 1 / reps.length
    if (commissionable.length < reps.length) uncommissioned.sales += base * share * (reps.length - commissionable.length)
    for (const rep of commissionable) {
      const r = byRep.get(rep)!
      const credited = base * share
      r.orderCount += 1
      r.sales += credited
      r.orders.push({
        id: o.id,
        orderNumber: o.id.slice(0, 8).toUpperCase(),
        date: o.created_at.slice(0, 10),
        customer: o.customer_name,
        productSales: base,
        sharePercent: round2(share * 100),
        credited: round2(credited),
        commission: round2(credited * rate),
      })
    }
  }

  const accounts = new Map(((accountsRes.data ?? []) as MoneyAccount[]).map((a) => [a.id, a]))
  const accountLabel = (a: MoneyAccount) => `${a.name}${a.holder ? ` — ${a.holder}` : ''}`

  const payments: CommissionPayment[] = ((paymentsRes.data ?? []) as { id: string; amount: number; date: string; description: string; payee: string | null; paid_from_account_id: string | null }[])
    .filter((p) => p.payee)
    .map((p) => {
      const acct = p.paid_from_account_id ? accounts.get(p.paid_from_account_id) : undefined
      return {
        id: p.id,
        rep: p.payee!,
        repName: repName(p.payee!),
        amount: round2(Number(p.amount)),
        date: p.date.slice(0, 10),
        note: noteFromDescription(p.payee!, p.description),
        paidFromAccountId: p.paid_from_account_id,
        paidFromName: acct ? accountLabel(acct) : '',
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))

  for (const p of payments) {
    const r = byRep.get(p.rep)
    if (r) r.paid += p.amount
  }

  const reps = [...byRep.values()].map((r) => {
    const sales = round2(r.sales)
    const earned = round2(r.sales * rate)
    const paid = round2(r.paid)
    return { ...r, sales, earned, paid, owed: round2(earned - paid) }
  })

  return {
    ratePercent,
    reps,
    payments,
    uncommissioned: { orderCount: uncommissioned.orderCount, sales: round2(uncommissioned.sales) },
    accounts: [...accounts.values()]
      .filter((a) => !a.archived)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((a) => ({ id: a.id, label: accountLabel(a) })),
  }
}
