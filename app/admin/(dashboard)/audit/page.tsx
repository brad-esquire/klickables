export const dynamic = 'force-dynamic'

import { requirePage } from '@/lib/rbac'
import { getPeople } from '@/lib/people'
import {
  ACTION_LABELS, PAGE_LABELS, PAGE_SIZE, deviceLabel, displayChanges, fetchAudit, filterQuery, formatWhen,
  loadLookups, parseFilters,
} from '@/lib/auditQuery'
import AuditLogView, { type AuditEntry } from '@/components/admin/AuditLogView'

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requirePage('audit.view')
  const filters = parseFilters(await searchParams)
  const [rows, names, people] = await Promise.all([fetchAudit(filters, PAGE_SIZE + 1), loadLookups(), getPeople()])
  const shown = rows.slice(0, PAGE_SIZE)
  const hasMore = rows.length > PAGE_SIZE

  const entries: AuditEntry[] = shown.map((r) => {
    const { changes, values } = displayChanges(r, names)
    const isSignIn = r.page === 'sign_in' || r.action.startsWith('sign_in')
    return {
      id: r.id,
      when: formatWhen(r.occurred_at),
      user: r.user_name,
      action: r.action,
      actionLabel: ACTION_LABELS[r.action] ?? r.action,
      summary: r.summary,
      pageLabel: r.page ? PAGE_LABELS[r.page] ?? r.page : '',
      ip: r.ip ?? '',
      location: r.location || '—',
      device: deviceLabel(r.user_agent),
      viaGrace: r.via_grace,
      changes,
      values,
      hasDetails: !isSignIn && (changes.length > 0 || values.length > 0),
    }
  })

  const userOptions = [...new Set([...people.map((p) => p.name), 'Website', 'Stripe', 'Unknown', ...(filters.user ? [filters.user] : [])])]
    .sort((a, b) => a.localeCompare(b))
  const pageOptions = [...Object.entries(PAGE_LABELS)].map(([value, label]) => ({ value, label }))
  const actionOptions = Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label }))

  return (
    <AuditLogView
      entries={entries}
      filters={{ user: filters.user, page: filters.page, action: filters.action, from: filters.from, to: filters.to }}
      userOptions={userOptions}
      pageOptions={pageOptions}
      actionOptions={actionOptions}
      csvHref={`/api/admin/audit/export${filterQuery({ ...filters, before: '' })}`}
      olderHref={hasMore ? `/admin/audit${filterQuery(filters, { before: shown[shown.length - 1].occurred_at })}` : null}
      newestHref={filters.before ? `/admin/audit${filterQuery({ ...filters, before: '' })}` : null}
    />
  )
}
