export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase'
import ExpenseModal from '@/components/admin/ExpenseModal'
import DeleteExpenseButton from '@/components/admin/DeleteExpenseButton'
import PostageEntryButton from '@/components/admin/PostageEntryButton'
import { COMMISSION_CATEGORY } from '@/types'
import { getPeople, personLabel } from '@/lib/people'
import type { Expense, MoneyAccount, PaymentEvent } from '@/types'
import { requirePage } from '@/lib/rbac'

interface ExpenseRow {
  id: string
  description: string
  amount: number
  category: string
  date: string
  source: 'manual' | 'order'
  orderId?: string
  expense?: Expense
  paymentEvent?: PaymentEvent
  paidFromAccountId: string | null
  // The sales rep paid, for commission payments.
  payee: string | null
  // Order-derived rows fall back to Stripe if no account is set; manual rows do not.
  paidFromFallback: 'stripe' | null
}

interface LoadedData {
  rows: ExpenseRow[]
  accountsById: Map<string, MoneyAccount>
}

async function getAllExpenses(): Promise<LoadedData> {
  const db = createAdminClient()
  const [{ data: manual }, { data: events }, { data: accounts }] = await Promise.all([
    db.from('expenses').select('*'),
    db.from('payment_events')
      .select('id, type, amount, note, stripe_id, created_at, order_id, paid_from_account_id, orders(id, created_at, shipped_at)')
      .in('type', ['stripe_fee', 'postage_cost']),
    db.from('money_accounts').select('*'),
  ])

  const accountsById = new Map<string, MoneyAccount>()
  for (const a of (accounts ?? []) as MoneyAccount[]) accountsById.set(a.id, a)

  const manualRows: ExpenseRow[] = (manual ?? []).map((e) => ({
    id: e.id,
    description: e.description,
    amount: e.amount,
    category: e.category,
    date: e.date,
    source: 'manual',
    expense: e,
    paidFromAccountId: e.paid_from_account_id ?? null,
    payee: e.payee ?? null,
    paidFromFallback: null,
  }))

  const orderRows: ExpenseRow[] = (events ?? []).map((e) => {
    const order = (Array.isArray(e.orders) ? e.orders[0] : e.orders) as { id: string; created_at: string; shipped_at: string | null } | null
    const orderNum = order?.id?.slice(0, 8).toUpperCase() ?? ''
    const isPostage = e.type === 'postage_cost'
    // Use the authoritative date from the order rather than payment_event created_at,
    // so retroactively-fetched rows show the correct payment/ship date.
    const date = isPostage
      ? (order?.shipped_at ?? order?.created_at ?? e.created_at).slice(0, 10)
      : (order?.created_at ?? e.created_at).slice(0, 10)
    return {
      id: e.id,
      description: isPostage
        ? `${e.note ?? 'Postage'} postage — Order #${orderNum}`
        : `Stripe fee — Order #${orderNum}`,
      amount: e.amount,
      category: isPostage ? 'Postage' : 'Stripe Fee',
      date,
      source: 'order',
      orderId: order?.id,
      paymentEvent: isPostage && order ? {
        id: e.id,
        order_id: order.id,
        type: 'postage_cost',
        amount: e.amount,
        stripe_id: e.stripe_id ?? null,
        note: e.note ?? null,
        paid_from_account_id: e.paid_from_account_id ?? null,
        created_at: e.created_at,
      } : undefined,
      paidFromAccountId: e.paid_from_account_id ?? null,
      payee: null,
      // Stripe fees ARE auto-deducted from the Stripe balance, so it's the implicit
      // default. Postage usually isn't — leave unassigned rows blank instead.
      paidFromFallback: isPostage ? null : 'stripe',
    }
  })

  return {
    rows: [...manualRows, ...orderRows].sort((a, b) => b.date.localeCompare(a.date)),
    accountsById,
  }
}

// Refunds are stored as negative amounts, so they can show up in any total.
function money(amount: number): string {
  return amount < 0 ? `−$${Math.abs(amount).toFixed(2)}` : `$${amount.toFixed(2)}`
}

const categoryColors: Record<string, string> = {
  Materials:           'bg-purple/10 text-purple',
  Packaging:           'bg-blue-50 text-blue-600',
  'Shipping Supplies': 'bg-sky-50 text-sky-600',
  Marketing:           'bg-pink/10 text-pink',
  Equipment:           'bg-orange-50 text-orange-600',
  Fees:                'bg-red-50 text-red-500',
  Other:               'bg-gray-100 text-gray-500',
  Postage:             'bg-sky-50 text-sky-600',
  'Stripe Fee':        'bg-red-50 text-red-500',
  [COMMISSION_CATEGORY]: 'bg-pink/10 text-pink',
}

export default async function ExpensesPage() {
  await requirePage('expenses.view')
  const [{ rows, accountsById }, people] = await Promise.all([getAllExpenses(), getPeople()])

  const total = rows.reduce((s, e) => s + e.amount, 0)

  const byCategory = rows.reduce<Record<string, number>>((acc, e) => {
    acc[e.category] = (acc[e.category] ?? 0) + e.amount
    return acc
  }, {})

  function paidFromLabel(row: ExpenseRow): { text: string; muted: boolean } {
    if (row.paidFromAccountId) {
      const acc = accountsById.get(row.paidFromAccountId)
      if (acc) return { text: acc.name, muted: false }
    }
    if (row.paidFromFallback === 'stripe') {
      return { text: 'Stripe', muted: true }
    }
    return { text: '—', muted: true }
  }

  return (
    <div className="max-w-5xl">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-black text-navy">Expenses</h1>
          {rows.length > 0 && (
            <p className="text-navy/50 text-sm mt-1">{rows.length} entries · total {money(total)}</p>
          )}
        </div>
        <ExpenseModal />
      </div>

      {rows.length === 0 ? (
        <div className="bg-white rounded-2xl p-10 shadow-sm border border-gray-100 text-center">
          <p className="text-navy/40 text-sm">No expenses recorded yet.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Category breakdown */}
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h2 className="font-black text-navy mb-4 text-sm uppercase tracking-wide">By Category</h2>
            <div className="flex flex-wrap gap-3">
              {Object.entries(byCategory)
                .sort(([, a], [, b]) => b - a)
                .map(([cat, amt]) => (
                  <div key={cat} className="flex items-center gap-2">
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${categoryColors[cat] ?? 'bg-gray-100 text-gray-500'}`}>
                      {cat}
                    </span>
                    <span className={`text-sm font-bold ${amt < 0 ? 'text-emerald-600' : 'text-navy'}`}>{money(amt)}</span>
                  </div>
                ))}
            </div>
          </div>

          {/* Expense list */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="overflow-x-auto"><table className="w-full min-w-[760px]">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className="text-left px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide">Date</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide">Description</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide">Category</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide">Paid To</th>
                  <th className="text-left px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide">Paid From</th>
                  <th className="text-right px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide">Amount</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {rows.map((e) => {
                  const paidFrom = paidFromLabel(e)
                  return (
                    <tr key={e.id} className="hover:bg-gray-50/50">
                      <td className="px-5 py-3.5 text-sm text-navy/60 whitespace-nowrap">
                        {new Date(e.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </td>
                      <td className="px-5 py-3.5 text-sm font-semibold text-navy">
                        {e.source === 'order' && e.orderId ? (
                          <Link href={`/admin/orders/${e.orderId}`} className="hover:text-purple transition-colors">
                            {e.description}
                          </Link>
                        ) : e.category === COMMISSION_CATEGORY ? (
                          <Link href="/admin/commissions" className="hover:text-purple transition-colors">
                            {e.description}
                          </Link>
                        ) : (
                          e.description
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${categoryColors[e.category] ?? 'bg-gray-100 text-gray-500'}`}>
                          {e.category}
                        </span>
                      </td>
                      <td className={`px-5 py-3.5 text-sm whitespace-nowrap ${e.payee ? 'font-semibold text-navy/70' : 'text-navy/40'}`}>
                        {e.payee ? personLabel(people, e.payee) : '—'}
                      </td>
                      <td className={`px-5 py-3.5 text-sm whitespace-nowrap ${paidFrom.muted ? 'text-navy/40 italic' : 'text-navy/70'}`}>
                        {e.source === 'order' && e.orderId ? (
                          <Link href={`/admin/orders/${e.orderId}`} className="hover:text-purple transition-colors">
                            {paidFrom.text}
                          </Link>
                        ) : (
                          paidFrom.text
                        )}
                      </td>
                      <td className={`px-5 py-3.5 text-sm font-bold text-right whitespace-nowrap ${e.amount < 0 ? 'text-emerald-600' : 'text-navy'}`}>
                        {money(e.amount)}
                      </td>
                      <td className="px-3 py-3.5">
                        {e.source === 'manual' && e.expense && e.category === COMMISSION_CATEGORY && (
                          <Link href="/admin/commissions" className="text-xs font-bold text-purple hover:underline whitespace-nowrap">Edit on Commissions</Link>
                        )}
                        {e.source === 'manual' && e.expense && e.category !== COMMISSION_CATEGORY && (
                          <div className="flex items-center gap-1">
                            <ExpenseModal expense={e.expense} />
                            <DeleteExpenseButton id={e.id} />
                          </div>
                        )}
                        {e.source === 'order' && e.paymentEvent && e.orderId && (
                          <div className="flex items-center gap-1">
                            <PostageEntryButton orderId={e.orderId} event={e.paymentEvent} />
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-100 bg-gray-50/50">
                  <td colSpan={5} className="px-5 py-3 text-sm font-black text-navy">Total</td>
                  <td className="px-5 py-3 text-sm font-black text-navy text-right">{money(total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table></div>
          </div>
        </div>
      )}
    </div>
  )
}
