'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { X, Plus, Pencil, Trash2 } from 'lucide-react'
import Button from '@/components/ui/Button'
import type { CommissionData, CommissionPayment, RepCommission } from '@/lib/commissions'

const inputCls = 'w-full border-2 border-gray-200 rounded-xl px-4 py-2.5 focus:outline-none focus:border-purple text-sm'
const labelCls = 'block text-sm font-bold text-navy mb-1.5'
const thCls = 'px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide'

function money(n: number): string {
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n < 0 ? `−$${s}` : `$${s}`
}

function fmtDate(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

interface PaymentForm {
  id: string | null // null = new payment
  rep: string
  amount: string
  date: string
  accountId: string
  note: string
}

interface Props {
  data: CommissionData
  ownOnly: boolean // a rep viewing their own figures only
  canCreate: boolean
  canEdit: boolean
  canDelete: boolean
}

export default function CommissionsView({ data, ownOnly, canCreate, canEdit, canDelete }: Props) {
  const router = useRouter()
  const { reps, payments, ratePercent, uncommissioned, accounts } = data

  const [ordersFor, setOrdersFor] = useState<RepCommission | null>(null)
  const [form, setForm] = useState<PaymentForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const repByKey = new Map(reps.map((r) => [r.rep, r]))
  const sum = (k: 'orderCount' | 'sales' | 'earned' | 'paid' | 'owed') => reps.reduce((s, r) => s + r[k], 0)
  const totals = { orders: sum('orderCount'), sales: sum('sales'), earned: sum('earned'), paid: sum('paid'), owed: sum('owed') }

  // Owed to a rep while editing a payment excludes that payment's current amount,
  // so the hint shows what's left if this payment were removed.
  function owedFor(rep: string, editingId: string | null): number {
    const r = repByKey.get(rep)
    if (!r) return 0
    const editing = editingId ? payments.find((p) => p.id === editingId) : null
    return r.owed + (editing && editing.rep === rep ? editing.amount : 0)
  }

  function openNew(rep: string) {
    const owed = owedFor(rep, null)
    setForm({ id: null, rep, amount: owed > 0 ? owed.toFixed(2) : '', date: today(), accountId: '', note: '' })
    setError('')
    setNotice('')
  }

  function openEdit(p: CommissionPayment) {
    setForm({ id: p.id, rep: p.rep, amount: p.amount.toFixed(2), date: p.date, accountId: p.paidFromAccountId ?? '', note: p.note })
    setError('')
    setNotice('')
  }

  function changeRep(rep: string) {
    if (!form) return
    // A new payment pre-fills with the new person's balance; an edit keeps its amount.
    const owed = owedFor(rep, form.id)
    setForm({ ...form, rep, amount: form.id ? form.amount : owed > 0 ? owed.toFixed(2) : '' })
  }

  async function save() {
    if (!form) return
    const amt = Number(form.amount)
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount greater than zero.'); return }
    if (!form.date) { setError('Enter the payment date.'); return }
    setSaving(true)
    setError('')
    const res = await fetch(form.id ? `/api/admin/commissions/payments/${form.id}` : '/api/admin/commissions/payments', {
      method: form.id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rep: form.rep, amount: amt, date: form.date, note: form.note, paid_from_account_id: form.accountId || null }),
    })
    setSaving(false)
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      setError(body?.error ?? 'Failed to save. Please try again.')
      return
    }
    const name = repByKey.get(form.rep)?.name ?? form.rep
    setNotice(form.id ? `Updated the payment to ${name}.` : `Recorded ${money(amt)} to ${name}. Added to Expenses as Commission Payment.`)
    setForm(null)
    router.refresh()
  }

  async function remove(p: CommissionPayment) {
    if (!confirm(`Delete the ${money(p.amount)} payment to ${p.repName} on ${fmtDate(p.date)}? Its expense line will be removed too.`)) return
    const res = await fetch(`/api/admin/commissions/payments/${p.id}`, { method: 'DELETE' })
    setNotice(res.ok ? 'Payment deleted, and its expense line removed.' : 'Failed to delete the payment.')
    router.refresh()
  }

  const formOwed = form ? owedFor(form.rep, form.id) : 0
  const formName = form ? repByKey.get(form.rep)?.name ?? form.rep : ''
  const formAccount = form ? accounts.find((a) => a.id === form.accountId)?.label : undefined

  return (
    <div className="max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-black text-navy">{ownOnly ? 'My Commission' : 'Commissions'}</h1>
          <p className="text-navy/50 text-sm mt-1">
            {ownOnly ? 'You earn' : 'Each rep earns'} {ratePercent}% of the product sales {ownOnly ? 'you’re' : 'they’re'} credited with, rounded to the nearest dollar. Figures are all-time.{' '}
            {!ownOnly && <Link href="/admin/settings" className="text-purple hover:underline">Change rate</Link>}
          </p>
        </div>
        {canCreate && reps.length > 0 && (
          <Button onClick={() => openNew(reps[0].rep)}>
            <Plus size={16} className="mr-1.5" />Record payment
          </Button>
        )}
      </div>

      {notice && (
        <div role="status" className="mb-6 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl px-4 py-3 text-sm font-semibold">{notice}</div>
      )}

      <div className="space-y-6">
        {/* Summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <SummaryCard label="Sales credited" value={money(totals.sales)} hint={`${totals.orders} order credits`} />
          <SummaryCard label="Commission earned" value={money(totals.earned)} hint={`${ratePercent}% of sales credited`} />
          <SummaryCard label="Commission paid" value={money(totals.paid)} hint={`${payments.length} payment${payments.length === 1 ? '' : 's'}, logged as expenses`} />
          <div className="bg-navy text-white rounded-2xl p-5 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-white/70">Balance owed</p>
            <p className="text-2xl font-black mt-1">{money(totals.owed)}</p>
            <p className="text-xs text-white/70 mt-1">Earned minus paid</p>
          </div>
        </div>

        {/* By person */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <h2 className="font-black text-navy text-sm uppercase tracking-wide px-5 pt-5 pb-2">By person</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className={`${thCls} text-left`}>Person</th>
                  <th className={`${thCls} text-right`}>Orders</th>
                  <th className={`${thCls} text-right`}>Sales credited</th>
                  <th className={`${thCls} text-right`}>Earned ({ratePercent}%)</th>
                  <th className={`${thCls} text-right`}>Paid</th>
                  <th className={`${thCls} text-right`}>Owed</th>
                  <th className="px-5 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {reps.map((r) => (
                  <tr key={r.rep} className="hover:bg-gray-50/50">
                    <td className="px-5 py-3.5 text-sm font-bold text-navy">{r.name}</td>
                    <td className="px-5 py-3.5 text-sm text-navy/70 text-right">{r.orderCount}</td>
                    <td className="px-5 py-3.5 text-sm text-navy/70 text-right">{money(r.sales)}</td>
                    <td className="px-5 py-3.5 text-sm font-semibold text-navy text-right">{money(r.earned)}</td>
                    <td className="px-5 py-3.5 text-sm text-navy/70 text-right">{money(r.paid)}</td>
                    <td className={`px-5 py-3.5 text-sm font-black text-right ${r.owed < 0 ? 'text-red-500' : 'text-navy'}`}>{money(r.owed)}</td>
                    <td className="px-5 py-2.5 text-right whitespace-nowrap">
                      <button
                        onClick={() => setOrdersFor(r)}
                        className="text-xs font-bold text-navy border border-gray-200 rounded-lg px-3 py-2 hover:border-navy/40 cursor-pointer"
                      >
                        Orders
                      </button>
                      {canCreate && (
                        <button
                          onClick={() => openNew(r.rep)}
                          className="ml-2 text-xs font-bold text-white bg-pink rounded-lg px-3 py-2 hover:opacity-90 cursor-pointer"
                        >
                          Pay
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-100 bg-gray-50/50 text-sm font-black text-navy">
                  <td className="px-5 py-3">Total</td>
                  <td className="px-5 py-3 text-right">{totals.orders}</td>
                  <td className="px-5 py-3 text-right">{money(totals.sales)}</td>
                  <td className="px-5 py-3 text-right">{money(totals.earned)}</td>
                  <td className="px-5 py-3 text-right">{money(totals.paid)}</td>
                  <td className="px-5 py-3 text-right">{money(totals.owed)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="px-5 py-3 text-xs text-navy/50 border-t border-gray-100">
            {!ownOnly && <>Not commissioned: <span className="font-bold text-navy/70">Website / no rep</span>, {uncommissioned.orderCount} orders, {money(uncommissioned.sales)} in product sales. </>}
            Orders with more than one rep are split evenly; &ldquo;Website&rdquo; on an order means it was paid online and doesn&apos;t take a share. Commission is on product sales after discounts and refunds; shipping isn&apos;t included. Each person&apos;s earned total is rounded to the nearest dollar.
          </p>
        </div>

        {/* Payments */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-5 pt-5 pb-2">
            <h2 className="font-black text-navy text-sm uppercase tracking-wide">{ownOnly ? 'Payments to me' : 'Commission payments'}</h2>
            <p className="text-xs text-navy/50 mt-1">Each payment is also an expense in the <span className="font-bold text-navy/70">Commission Payment</span> category, so it&apos;s counted in Expenses, Money and Accounting.</p>
          </div>
          {payments.length === 0 ? (
            <p className="px-5 pb-6 pt-2 text-sm text-navy/40">{ownOnly ? 'No commission has been paid to you yet.' : 'No commission payments recorded yet.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className={`${thCls} text-left`}>Date</th>
                    <th className={`${thCls} text-left`}>Paid to</th>
                    <th className={`${thCls} text-left`}>Paid from</th>
                    <th className={`${thCls} text-left`}>Note</th>
                    <th className={`${thCls} text-right`}>Amount</th>
                    <th className="px-3 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {payments.map((p) => (
                    <tr key={p.id} className="hover:bg-gray-50/50">
                      <td className="px-5 py-3.5 text-sm text-navy/60 whitespace-nowrap">{fmtDate(p.date)}</td>
                      <td className="px-5 py-3.5 text-sm font-bold text-navy">{p.repName}</td>
                      <td className={`px-5 py-3.5 text-sm ${p.paidFromName ? 'text-navy/70' : 'text-navy/40 italic'}`}>{p.paidFromName || '—'}</td>
                      <td className="px-5 py-3.5 text-sm text-navy/60">{p.note || '—'}</td>
                      <td className="px-5 py-3.5 text-sm font-bold text-navy text-right whitespace-nowrap">{money(p.amount)}</td>
                      <td className="px-3 py-3.5">
                        <div className="flex items-center gap-1">
{canEdit && (
                          <button onClick={() => openEdit(p)} aria-label={`Edit payment to ${p.repName}`} className="p-1.5 text-navy/40 hover:text-navy transition-colors cursor-pointer rounded-lg hover:bg-gray-100">
                            <Pencil size={14} />
                          </button>
                          )}
                          {canDelete && (
                          <button onClick={() => remove(p)} aria-label={`Delete payment to ${p.repName}`} className="p-1.5 text-navy/40 hover:text-red-500 transition-colors cursor-pointer rounded-lg hover:bg-red-50">
                            <Trash2 size={14} />
                          </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Orders pop-up */}
      {ordersFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOrdersFor(null)} />
          <div role="dialog" aria-modal="true" aria-labelledby="orders-title" className="relative bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-4 p-6 pb-4">
              <div>
                <h2 id="orders-title" className="text-lg font-black text-navy">Orders credited to {ordersFor.name}</h2>
                <p className="text-sm text-navy/50 mt-1">
                  {ordersFor.orderCount} orders · {money(ordersFor.sales)} in sales credited · {money(ordersFor.earned)} earned
                </p>
              </div>
              <button onClick={() => setOrdersFor(null)} aria-label="Close" className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="overflow-auto border-t border-gray-100">
              {ordersFor.orders.length === 0 ? (
                <p className="p-6 text-sm text-navy/40">No paid orders credited to {ordersFor.name} yet.</p>
              ) : (
                <table className="w-full min-w-[680px]">
                  <thead className="sticky top-0 bg-gray-50">
                    <tr>
                      <th className={`${thCls} text-left`}>Date</th>
                      <th className={`${thCls} text-left`}>Order</th>
                      <th className={`${thCls} text-left`}>Customer</th>
                      <th className={`${thCls} text-right`}>Product sales</th>
                      <th className={`${thCls} text-right`}>Share</th>
                      <th className={`${thCls} text-right`}>Credited</th>
                      <th className={`${thCls} text-right`}>Commission</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {ordersFor.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="px-5 py-3 text-sm text-navy/60 whitespace-nowrap">{fmtDate(o.date)}</td>
                        <td className="px-5 py-3 text-sm font-bold">
                          <Link href={`/admin/orders/${o.id}`} className="text-purple hover:underline">#{o.orderNumber}</Link>
                        </td>
                        <td className="px-5 py-3 text-sm text-navy">{o.customer}</td>
                        <td className="px-5 py-3 text-sm text-navy/70 text-right">{money(o.productSales)}</td>
                        <td className="px-5 py-3 text-sm text-navy/70 text-right">{o.sharePercent}%</td>
                        <td className="px-5 py-3 text-sm text-navy/70 text-right">{money(o.credited)}</td>
                        <td className="px-5 py-3 text-sm font-bold text-navy text-right">{money(o.commission)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-100 bg-gray-50/50 text-sm font-black text-navy">
                      <td className="px-5 py-3" colSpan={5}>Total</td>
                      <td className="px-5 py-3 text-right">{money(ordersFor.sales)}</td>
                      <td className="px-5 py-3 text-right">{money(ordersFor.earned)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-gray-100">
              <p className="text-xs text-navy/50">Order numbers open the order. Shared orders are split evenly between reps (&ldquo;Website&rdquo; doesn&apos;t take a share). The commission total is rounded to the nearest dollar.</p>
              <Button variant="outline" size="sm" onClick={() => setOrdersFor(null)}>Close</Button>
            </div>
          </div>
        </div>
      )}

      {/* Record / edit payment pop-up */}
      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setForm(null)} />
          <div role="dialog" aria-modal="true" aria-labelledby="pay-title" className="relative bg-white rounded-2xl shadow-xl p-6 w-full max-w-md">
            <div className="flex items-center justify-between mb-5">
              <h2 id="pay-title" className="text-lg font-black text-navy">{form.id ? 'Edit commission payment' : 'Record commission payment'}</h2>
              <button onClick={() => setForm(null)} aria-label="Close" className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="pay-rep" className={labelCls}>Paid to</label>
                <select id="pay-rep" value={form.rep} onChange={(e) => changeRep(e.target.value)} className={inputCls}>
                  {reps.map((r) => (
                    <option key={r.rep} value={r.rep}>{r.name} (owed {money(owedFor(r.rep, form.id))})</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pay-amount" className={labelCls}>Amount ($)</label>
                  <input id="pay-amount" type="number" step="0.01" min="0" value={form.amount} onChange={(e) => { setForm({ ...form, amount: e.target.value }); setError('') }} placeholder="0.00" className={inputCls} />
                </div>
                <div>
                  <label htmlFor="pay-date" className={labelCls}>Date</label>
                  <input id="pay-date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={inputCls} />
                </div>
              </div>
              <p className="text-xs text-navy/50 -mt-2">{formName} is owed {money(formOwed)}. You can pay part of it now and the rest later.</p>

              <div>
                <label htmlFor="pay-from" className={labelCls}>Paid from <span className="font-normal text-navy/40">(optional — links it to the Money ledger)</span></label>
                <select id="pay-from" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} className={inputCls}>
                  <option value="">Not tracked</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </div>

              <div>
                <label htmlFor="pay-note" className={labelCls}>Note <span className="font-normal text-navy/40">(optional)</span></label>
                <input id="pay-note" type="text" maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="e.g. October commission" className={inputCls} />
              </div>

              <p className="bg-purple/10 rounded-xl px-4 py-3 text-xs text-navy">
                Saves an expense: {money(Number(form.amount) || 0)}, category Commission Payment, paid to {formName}{formAccount ? `, from ${formAccount}` : ''}.
              </p>

              {error && <p className="text-red-500 text-sm">{error}</p>}
            </div>

            <div className="flex gap-3 mt-6">
              <Button variant="outline" size="sm" onClick={() => setForm(null)} className="flex-1">Cancel</Button>
              <Button onClick={save} disabled={saving} size="sm" className="flex-1">
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Save payment'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SummaryCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
      <p className="text-xs font-bold uppercase tracking-wide text-navy/50">{label}</p>
      <p className="text-2xl font-black text-navy mt-1">{value}</p>
      <p className="text-xs text-navy/50 mt-1">{hint}</p>
    </div>
  )
}
