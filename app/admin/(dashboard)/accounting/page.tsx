export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Download } from 'lucide-react'
import { getAccountingData, type DateRange } from '@/lib/accounting'
import { requirePage } from '@/lib/rbac'

const DATE = /^\d{4}-\d{2}-\d{2}$/

function money(n: number): string {
  return n < 0 ? `−$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`
}

function rangeQuery(r: DateRange): string {
  const q = new URLSearchParams()
  if (r.from) q.set('from', r.from)
  if (r.to) q.set('to', r.to)
  const s = q.toString()
  return s ? `?${s}` : ''
}

export default async function AccountingPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requirePage('accounting.view')
  const sp = await searchParams
  const range: DateRange = {
    from: sp.from && DATE.test(sp.from) ? sp.from : null,
    to: sp.to && DATE.test(sp.to) ? sp.to : null,
  }
  const { summary: s } = await getAccountingData(range)

  const year = new Date().getFullYear()
  const presets: { label: string; range: DateRange }[] = [
    { label: `This year (${year})`, range: { from: `${year}-01-01`, to: `${year}-12-31` } },
    { label: `Last year (${year - 1})`, range: { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` } },
    { label: 'All time', range: { from: null, to: null } },
  ]
  const isActive = (r: DateRange) => r.from === range.from && r.to === range.to
  const q = rangeQuery(range)

  const downloads = [
    { report: 'orders', title: 'Orders & cash received', detail: `${s.orderCount} orders: items, discounts, shipping, refunds, payment method and fees per order.` },
    { report: 'expenses', title: 'Expenses', detail: 'Every expense line: manual entries, Stripe and processor fees, and postage, with category and paid-from account.' },
    { report: 'summary', title: 'Expense & P&L summary', detail: 'Income totals, expenses by category, net profit, and a month-by-month breakdown.' },
  ]

  return (
    <div className="max-w-5xl">
      <div className="mb-8">
        <h1 className="text-3xl font-black text-navy">Accounting</h1>
        <p className="text-navy/50 text-sm mt-1">Download CSVs for your accountant, or to upload to an AI tool for a profit &amp; loss summary.</p>
      </div>

      <div className="space-y-6">
        {/* Period */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h2 className="font-black text-navy mb-4 text-sm uppercase tracking-wide">Period</h2>
          <div className="flex flex-wrap gap-2 mb-4">
            {presets.map((p) => (
              <Link
                key={p.label}
                href={`/admin/accounting${rangeQuery(p.range)}`}
                className={`text-sm font-semibold px-3 py-1.5 rounded-full border transition-colors ${isActive(p.range) ? 'bg-navy text-white border-navy' : 'border-gray-200 text-navy/70 hover:border-navy/40'}`}
              >
                {p.label}
              </Link>
            ))}
          </div>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-bold text-navy/50 uppercase tracking-wide">
              From
              <input type="date" name="from" defaultValue={range.from ?? ''} className="block mt-1 border border-gray-200 rounded-xl px-3 py-2 text-sm text-navy font-normal normal-case" />
            </label>
            <label className="text-xs font-bold text-navy/50 uppercase tracking-wide">
              To
              <input type="date" name="to" defaultValue={range.to ?? ''} className="block mt-1 border border-gray-200 rounded-xl px-3 py-2 text-sm text-navy font-normal normal-case" />
            </label>
            <button type="submit" className="bg-purple text-white text-sm font-bold px-4 py-2 rounded-xl hover:opacity-90">Apply</button>
          </form>
        </div>

        {/* Downloads */}
        <div className="grid gap-4 md:grid-cols-3">
          {downloads.map((d) => (
            <a
              key={d.report}
              href={`/api/admin/accounting/${d.report}${q}`}
              className="group bg-white rounded-2xl p-5 shadow-sm border border-gray-100 hover:border-purple/40 transition-colors flex flex-col"
            >
              <div className="flex items-center gap-2 text-navy font-black">
                <Download size={18} className="text-purple" />
                {d.title}
              </div>
              <p className="text-sm text-navy/60 mt-2 flex-1">{d.detail}</p>
              <span className="text-sm font-bold text-purple mt-3 group-hover:underline">Download CSV</span>
            </a>
          ))}
        </div>

        {/* P&L preview */}
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h2 className="font-black text-navy mb-4 text-sm uppercase tracking-wide">Profit &amp; loss preview</h2>
          <div className="grid gap-8 md:grid-cols-2">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-gray-50">
                <tr><td className="py-2 text-navy/70">Product sales</td><td className="py-2 text-right font-semibold text-navy">{money(s.productSales)}</td></tr>
                <tr><td className="py-2 text-navy/70">Discounts</td><td className="py-2 text-right font-semibold text-navy">{money(-s.discounts)}</td></tr>
                <tr><td className="py-2 text-navy/70">Shipping charged</td><td className="py-2 text-right font-semibold text-navy">{money(s.shippingCharged)}</td></tr>
                <tr><td className="py-2 text-navy/70">Refunds</td><td className="py-2 text-right font-semibold text-navy">{money(-s.refunds)}</td></tr>
                <tr><td className="py-2 font-black text-navy">Net revenue</td><td className="py-2 text-right font-black text-navy">{money(s.netRevenue)}</td></tr>
              </tbody>
            </table>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-gray-50">
                {s.expensesByCategory.length === 0 && (
                  <tr><td className="py-2 text-navy/40" colSpan={2}>No expenses in this period.</td></tr>
                )}
                {s.expensesByCategory.map((c) => (
                  <tr key={c.category}><td className="py-2 text-navy/70">{c.category}</td><td className="py-2 text-right font-semibold text-navy">{money(c.amount)}</td></tr>
                ))}
                <tr><td className="py-2 font-black text-navy">Total expenses</td><td className="py-2 text-right font-black text-navy">{money(s.totalExpenses)}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="mt-4 pt-4 border-t-2 border-gray-100 flex justify-between items-baseline">
            <span className="font-black text-navy">Net profit</span>
            <span className={`text-xl font-black ${s.netProfit < 0 ? 'text-red-500' : 'text-emerald-600'}`}>{money(s.netProfit)}</span>
          </div>
          <p className="text-xs text-navy/40 mt-3">Pending and cancelled orders aren&apos;t counted as sales. Processor fees are counted once, as expenses.</p>
        </div>
      </div>
    </div>
  )
}
