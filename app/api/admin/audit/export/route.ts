import { NextRequest, NextResponse } from 'next/server'
import { requireApi } from '@/lib/rbac'
import { ACTION_LABELS, PAGE_LABELS, deviceLabel, fetchAudit, parseFilters, toInstant } from '@/lib/auditQuery'

// Upper bound per download; filter by date for older history.
const MAX_ROWS = 50_000

function cell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  // Stop spreadsheet apps treating a value as a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export async function GET(req: NextRequest) {
  const g = await requireApi('audit.view')
  if (!g.ok) return g.response
  const filters = parseFilters(Object.fromEntries(req.nextUrl.searchParams))
  const rows = await fetchAudit({ ...filters, before: '' }, MAX_ROWS)

  const header = ['When', 'User', 'Action', 'Page', 'Summary', 'Grace period', 'IP address', 'Location', 'Device', 'User agent', 'Changes']
  const lines = [header.map(cell).join(',')]
  for (const r of rows) {
    const when = toInstant(r.occurred_at)
    lines.push([
      Number.isNaN(when.getTime()) ? r.occurred_at : when.toISOString(),
      r.user_name,
      ACTION_LABELS[r.action] ?? r.action,
      r.page ? PAGE_LABELS[r.page] ?? r.page : '',
      r.summary,
      r.via_grace ? 'Yes' : 'No',
      r.ip ?? '',
      r.location ?? '',
      r.user_agent ? deviceLabel(r.user_agent) : '',
      r.user_agent ?? '',
      r.changes ? JSON.stringify(r.changes) : '',
    ].map(cell).join(','))
  }

  const stamp = new Date().toISOString().slice(0, 10)
  return new NextResponse('﻿' + lines.join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="audit-log-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
