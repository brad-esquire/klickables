// Reading the audit log for the Audit Log page and its CSV export: filters,
// paging, and turning stored values into something readable.

import 'server-only'
import { createAdminClient } from './supabase'
import { PAGES } from './permissions'
import { getPeople, personLabel } from './people'

// The shop's local time, used for showing times and for the From/To date filters.
export const SHOP_TIME_ZONE = 'America/Los_Angeles'
export const PAGE_SIZE = 100

export const ACTION_LABELS: Record<string, string> = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  sign_in: 'Signed in',
  sign_in_failed: 'Failed sign-in',
  sign_in_blocked: 'Sign-in paused',
  password_change: 'Password changed',
}

export const PAGE_LABELS: Record<string, string> = {
  ...Object.fromEntries(PAGES.map((p) => [p.key, p.label])),
  sign_in: 'Sign-in',
}

export interface AuditFilters {
  user: string
  page: string
  action: string
  from: string // YYYY-MM-DD
  to: string   // YYYY-MM-DD
  before: string // cursor: ISO time of the last entry on the previous page
}

export interface AuditRow {
  id: string
  occurred_at: string
  user_id: string | null
  user_name: string
  action: string
  page: string | null
  entity_type: string | null
  entity_id: string | null
  summary: string
  changes: unknown
  via_grace: boolean
  ip: string | null
  location: string | null
  user_agent: string | null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function parseFilters(sp: Record<string, string | string[] | undefined>): AuditFilters {
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v)?.trim() ?? ''
  }
  const before = one('before')
  return {
    user: one('user'),
    page: one('page'),
    action: one('action'),
    from: DATE_RE.test(one('from')) ? one('from') : '',
    to: DATE_RE.test(one('to')) ? one('to') : '',
    before: before && Number.isFinite(Date.parse(before)) ? before : '',
  }
}

export function filterQuery(f: AuditFilters, extra: Partial<AuditFilters> = {}): string {
  const all = { ...f, ...extra }
  const qs = new URLSearchParams()
  for (const k of ['user', 'page', 'action', 'from', 'to', 'before'] as const) if (all[k]) qs.set(k, all[k])
  const s = qs.toString()
  return s ? `?${s}` : ''
}

// How far the zone is ahead of UTC at a given instant, in ms.
function zoneOffset(utcMs: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: SHOP_TIME_ZONE, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]),
  )
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

// Midnight at the start of a shop-local date, as a UTC timestamp.
function startOfLocalDay(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d)
  let t = guess - zoneOffset(guess)
  t = guess - zoneOffset(t) // second pass handles a DST change near midnight
  return t
}

// Fetches up to `limit` entries matching the filters, newest first. The local
// SQLite shim has no .lt() or .range(), so paging steps back from a cursor with
// .lte(cursor − 1ms); entries are written with millisecond timestamps.
export async function fetchAudit(f: AuditFilters, limit: number): Promise<AuditRow[]> {
  const db = createAdminClient()
  let q = db.from('audit_log').select('*')
  if (f.user) q = q.eq('user_name', f.user)
  if (f.page) q = q.eq('page', f.page)
  if (f.action) q = q.eq('action', f.action)
  if (f.from) q = q.gte('occurred_at', new Date(startOfLocalDay(f.from)).toISOString())
  if (f.to) {
    const next = new Date(startOfLocalDay(f.to) + 36 * 3600_000).toISOString().slice(0, 10)
    q = q.lte('occurred_at', new Date(startOfLocalDay(next) - 1).toISOString())
  }
  if (f.before) q = q.lte('occurred_at', new Date(Date.parse(f.before) - 1).toISOString())
  const { data } = await q.order('occurred_at', { ascending: false }).limit(limit)
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...(r as unknown as AuditRow),
    via_grace: !!r.via_grace,
    changes: typeof r.changes === 'string' ? safeJson(r.changes) : r.changes ?? null,
  }))
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s) } catch { return null }
}

export function toInstant(v: string): Date {
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z'
  return new Date(iso)
}

export function formatWhen(v: string): string {
  const d = toInstant(v)
  if (Number.isNaN(d.getTime())) return v
  const year = (x: Date) => x.toLocaleString('en-US', { timeZone: SHOP_TIME_ZONE, year: 'numeric' })
  return d.toLocaleString('en-US', {
    timeZone: SHOP_TIME_ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    ...(year(d) === year(new Date()) ? {} : { year: 'numeric' }),
  })
}

// "Chrome on Mac", from a user agent string.
export function deviceLabel(ua: string | null): string {
  if (!ua) return 'Unknown device'
  const browser =
    /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : /^curl\//.test(ua) ? 'curl'
    : null
  const os =
    /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux'
    : null
  if (browser && os) return `${browser} on ${os}`
  return browser ?? os ?? ua.slice(0, 60)
}

// ─── Showing stored values ───────────────────────────────────────────────────

const MONEY_FIELDS = new Set(['amount', 'total', 'subtotal', 'shipping_cost', 'discount_amount', 'price', 'postage'])
const ACCOUNT_FIELDS = new Set(['paid_from_account_id', 'from_account_id', 'to_account_id'])
const PERSON_FIELDS = new Set(['sales_reps', 'cash_holder', 'payee'])

export interface NameLookups {
  accounts: Map<string, string>
  roles: Map<string, string>
  person: (handle: string) => string
}

export async function loadLookups(): Promise<NameLookups> {
  const db = createAdminClient()
  const [{ data: accounts }, { data: roles }, people] = await Promise.all([
    db.from('money_accounts').select('id, name'),
    db.from('roles').select('id, name'),
    getPeople(),
  ])
  return {
    accounts: new Map(((accounts ?? []) as { id: string; name: string }[]).map((a) => [a.id, a.name])),
    roles: new Map(((roles ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name])),
    person: (h) => personLabel(people, h),
  }
}

function plain(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (Array.isArray(v)) {
    if (v.length === 0) return '—'
    const parts = v.map(plain)
    return parts.join(v.some((x) => x && typeof x === 'object') ? '; ' : ', ')
  }
  if (typeof v === 'object') {
    const parts = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && x !== '')
      .map(([k, x]) => `${k}: ${plain(x)}`)
    return parts.length ? parts.join(', ') : '—'
  }
  return String(v)
}

export function formatValue(field: string, v: unknown, names: NameLookups): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return '—'
  if (MONEY_FIELDS.has(field)) {
    const n = Number(v)
    if (Number.isFinite(n)) return n < 0 ? `−$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`
  }
  if (ACCOUNT_FIELDS.has(field) && typeof v === 'string') return names.accounts.get(v) ?? v
  if (field === 'role_id' && typeof v === 'string') return names.roles.get(v) ?? v
  if (PERSON_FIELDS.has(field)) {
    if (Array.isArray(v)) return v.map((h) => names.person(String(h))).join(', ')
    if (typeof v === 'string') return names.person(v)
  }
  return plain(v)
}

export interface DisplayChange { label: string; before: string; after: string }
export interface DisplayValue { label: string; value: string }

// Splits stored changes into the shape the Details panel shows.
export function displayChanges(row: AuditRow, names: NameLookups): { changes: DisplayChange[]; values: DisplayValue[] } {
  const list = Array.isArray(row.changes) ? (row.changes as Record<string, unknown>[]) : []
  const changes: DisplayChange[] = []
  const values: DisplayValue[] = []
  for (const c of list) {
    if (!c || typeof c !== 'object') continue
    const field = String(c.field ?? '')
    const label = String(c.label ?? field)
    if ('value' in c) values.push({ label, value: formatValue(field, c.value, names) })
    else changes.push({ label, before: formatValue(field, c.before, names), after: formatValue(field, c.after, names) })
  }
  return { changes, values }
}
