import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { getAccountingData, ordersCsv, expensesCsv, summaryCsv, type DateRange } from '@/lib/accounting'

const DATE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { report } = await params
  if (report !== 'orders' && report !== 'expenses' && report !== 'summary') {
    return NextResponse.json({ error: 'Unknown report' }, { status: 404 })
  }

  const sp = req.nextUrl.searchParams
  const from = sp.get('from')
  const to = sp.get('to')
  const range: DateRange = {
    from: from && DATE.test(from) ? from : null,
    to: to && DATE.test(to) ? to : null,
  }

  const data = await getAccountingData(range)
  const csv = report === 'orders' ? ordersCsv(data) : report === 'expenses' ? expensesCsv(data) : summaryCsv(data, range)
  const period = range.from || range.to ? `${range.from ?? 'start'}_to_${range.to ?? 'today'}` : 'all-time'

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="klickables-${report}-${period}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
