// Sales-rep commissions.
//
// Earned: each paid order (not pending/cancelled) has a commissionable base of
// what the customer actually paid: the order total less shipping charged and less
// refunds (never below zero). The total, not the item prices, is the true sale —
// reps sometimes sell above or below the listed price.
// The base is split evenly across the people credited on the order — 'website'
// (paid online) is ignored for the split — and each earns the configured rate on
// their share. An order credited only to 'website' earns no commission. Each rep's
// total earned is rounded to the nearest dollar.
//
// Reps are admin users (lib/people.ts): `sales_reps` and `payee` hold their handle.
//
// Paid: commission payments are expenses in COMMISSION_CATEGORY with `payee` set
// to the rep, so they flow into the Expenses page, the Money ledger and the
// Accounting exports like any other expense.

import 'server-only'
import { createAdminClient } from './supabase'
import { COMMISSION_CATEGORY, DEFAULT_COMMISSION_RATE, type MoneyAccount } from '@/types'
import { getPeople, isKnownPerson, personLabel, pickablePeople, WEBSITE, type Person } from './people'

export interface CommissionOrder {
  id: string
  orderNumber: string
  date: string
  customer: string
  amountPaid: number // the order's commissionable base: total − shipping − refunds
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

// The expense description carries the note so it reads well on the Expenses page
// and in exports; noteFromDescription recovers it for editing. The note is
// whatever follows the first " (" — robust to the person being renamed since.
export function commissionDescription(name: string, note: string): string {
  const base = `Commission — ${name}`
  return note ? `${base} (${note})` : base
}

export function noteFromDescription(description: string): string {
  const m = /^Commission — .*? \((.*)\)$/.exec(description)
  return m ? m[1] : ''
}

const PAYMENT_DATE = /^\d{4}-\d{2}-\d{2}$/

// Turns a commission-payment request body into an expenses row, or an error message.
export async function paymentToExpense(body: unknown): Promise<{ row: Record<string, unknown> } | { error: string }> {
  const { rep, amount, date, note, paid_from_account_id } = (body ?? {}) as Record<string, unknown>
  if (typeof rep !== 'string' || !(await isKnownPerson(rep, false))) return { error: 'Choose who was paid.' }
  const amt = Math.round(Number(amount) * 100) / 100
  if (!Number.isFinite(amt) || amt <= 0) return { error: 'Enter an amount greater than zero.' }
  if (typeof date !== 'string' || !PAYMENT_DATE.test(date)) return { error: 'Enter the payment date.' }
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 200) : ''
  return {
    row: {
      description: commissionDescription(personLabel(await getPeople(), rep), cleanNote),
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
  total: number | null
  shipping_cost: number | null
  sales_reps: string[] | null
}

// `onlyRep` limits everything to one person's figures — what a rep sees when
// they can view their own commission but not everyone's.
export async function getCommissionData(onlyRep?: string): Promise<CommissionData> {
  const db = createAdminClient()
  const [ratePercent, people, ordersRes, refundsRes, paymentsRes, accountsRes] = await Promise.all([
    getCommissionRate(),
    getPeople(),
    db.from('orders').select('id, created_at, customer_name, status, total, shipping_cost, sales_reps'),
    db.from('payment_events').select('order_id, amount').eq('type', 'refund_issued'),
    db.from('expenses').select('id, amount, date, description, payee, paid_from_account_id').eq('category', COMMISSION_CATEGORY),
    db.from('money_accounts').select('*'),
  ])
  const rate = ratePercent / 100

  const refunds = new Map<string, number>()
  for (const r of (refundsRes.data ?? []) as { order_id: string; amount: number }[]) {
    refunds.set(r.order_id, (refunds.get(r.order_id) ?? 0) + Number(r.amount))
  }

  const blank = (rep: string): RepCommission => ({ rep, name: personLabel(people as Person[], rep), orderCount: 0, sales: 0, earned: 0, paid: 0, owed: 0, orders: [] })
  // Everyone who can currently be credited, plus anyone found on past orders or
  // payments (e.g. since deactivated), so history never drops off the report.
  const byRep = new Map<string, RepCommission>(pickablePeople(people).map((p) => [p.value, blank(p.value)]))
  const repFor = (handle: string) => {
    if (!byRep.has(handle)) byRep.set(handle, blank(handle))
    return byRep.get(handle)!
  }
  const uncommissioned = { orderCount: 0, sales: 0 }

  const orders = ((ordersRes.data ?? []) as OrderRow[])
    .filter((o) => o.status !== 'pending' && o.status !== 'cancelled')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  for (const o of orders) {
    const base = Math.max(0, round2(Number(o.total ?? 0) - Number(o.shipping_cost ?? 0) - (refunds.get(o.id) ?? 0)))
    const reps = (o.sales_reps ?? []).filter(Boolean)
    const commissionable = reps.filter((r) => r !== WEBSITE.value)
    if (commissionable.length === 0) {
      uncommissioned.orderCount += 1
      uncommissioned.sales += base
      continue
    }
    // 'Website' on an order only records that the customer paid online; it never
    // takes a share. The commission is split evenly across the people credited.
    const share = 1 / commissionable.length
    for (const rep of commissionable) {
      const r = repFor(rep)
      const credited = base * share
      r.orderCount += 1
      r.sales += credited
      r.orders.push({
        id: o.id,
        orderNumber: o.id.slice(0, 8).toUpperCase(),
        date: o.created_at.slice(0, 10),
        customer: o.customer_name,
        amountPaid: base,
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
        repName: personLabel(people, p.payee!),
        amount: round2(Number(p.amount)),
        date: p.date.slice(0, 10),
        note: noteFromDescription(p.description),
        paidFromAccountId: p.paid_from_account_id,
        paidFromName: acct ? accountLabel(acct) : '',
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))

  for (const p of payments) repFor(p.rep).paid += p.amount

  const allReps = [...byRep.values()].map((r) => {
    const sales = round2(r.sales)
    // Earned is rounded to the nearest whole dollar (on the rep's total, not per
    // order, so rounding doesn't accumulate) so payouts come out to even dollars.
    const earned = Math.round(r.sales * rate)
    const paid = round2(r.paid)
    return { ...r, sales, earned, paid, owed: round2(earned - paid) }
  })
  // Only people with commission earned or paid are listed, so accounts that never
  // sell (e.g. an owner's Admin login) stay off the report.
  const listed = allReps
    .filter((r) => r.earned !== 0 || r.paid !== 0)
    .sort((a, b) => a.name.localeCompare(b.name))

  return {
    ratePercent,
    reps: onlyRep ? listed.filter((r) => r.rep === onlyRep).concat(listed.some((r) => r.rep === onlyRep) ? [] : [blank(onlyRep)]) : listed,
    payments: onlyRep ? payments.filter((p) => p.rep === onlyRep) : payments,
    uncommissioned: onlyRep ? { orderCount: 0, sales: 0 } : { orderCount: uncommissioned.orderCount, sales: round2(uncommissioned.sales) },
    accounts: [...accounts.values()]
      .filter((a) => !a.archived)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((a) => ({ id: a.id, label: accountLabel(a) })),
  }
}
