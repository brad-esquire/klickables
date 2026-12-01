// Audit trail: who changed what, when, and from where.
//
// Changes are stored as structured JSON:
//   update → [{ field, label, before, after }]  (only fields that changed)
//   create → [{ field, label, value }]          (what the record was created with)
//   delete → [{ field, label, value }]          (what it held when deleted)
// Password hashes are never stored; a password change is recorded without values.

import 'server-only'
import { createAdminClient } from './supabase'

export interface RequestMeta {
  ip: string | null
  location: string | null
  userAgent: string | null
}

export interface Actor {
  id: string | null
  name: string
}

export type AuditAction =
  | 'create' | 'update' | 'delete'
  | 'sign_in' | 'sign_in_failed' | 'sign_in_blocked' | 'password_change'

export interface FieldChange { field: string; label: string; before: unknown; after: unknown }
export interface FieldValue { field: string; label: string; value: unknown }

// Netlify adds the visitor's IP and an approximate location to every request,
// so no outside lookup service is needed. Locally both are usually absent.
export function requestMeta(headers: Headers): RequestMeta {
  const ip =
    headers.get('x-nf-client-connection-ip') ??
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    headers.get('x-real-ip') ??
    null
  let location: string | null = null
  const geo = headers.get('x-nf-geo')
  if (geo) {
    try {
      const g = JSON.parse(Buffer.from(geo, 'base64').toString('utf8')) as {
        city?: string; subdivision?: { code?: string }; country?: { code?: string }
      }
      location = [g.city, g.subdivision?.code, g.country?.code].filter(Boolean).join(', ') || null
    } catch { /* malformed header: leave location empty */ }
  }
  return { ip, location, userAgent: headers.get('user-agent')?.slice(0, 300) ?? null }
}

// Columns that are bookkeeping rather than content.
const IGNORED_FIELDS = new Set(['id', 'created_at', 'updated_at', 'created_by', 'password_hash'])

const FIELD_LABELS: Record<string, string> = {
  customer_name: 'Customer', email: 'Email', shipping_address: 'Shipping address', status: 'Status',
  subtotal: 'Subtotal', shipping_cost: 'Shipping', discount_amount: 'Discount', total: 'Total',
  discount_code: 'Discount code', payment_method: 'Payment method', payment_method_other: 'Payment method (other)',
  sales_reps: 'Sales reps', cash_holder: 'Cash held by', fulfillment_type: 'Fulfillment', pickup_location: 'Pickup location',
  tracking_number: 'Tracking number', shipping_carrier: 'Carrier', shipped_at: 'Shipped at', fulfilled_at: 'Fulfilled at',
  notes: 'Notes', items: 'Items', stripe_payment_intent_id: 'Stripe payment',
  description: 'Description', amount: 'Amount', category: 'Category', date: 'Date',
  paid_from_account_id: 'Paid from', payee: 'Paid to', note: 'Note', type: 'Type',
  name: 'Name', slug: 'Slug', price: 'Price', images: 'Images', active: 'Active', stock: 'Stock',
  code: 'Code', discount_type: 'Discount type', discount_value: 'Discount value', max_uses: 'Max uses', uses_count: 'Times used',
  value: 'Value', role_id: 'Role', must_change_password: 'Must set password', handle: 'Handle',
  from_account_id: 'From account', to_account_id: 'To account', occurred_at: 'Date', kind: 'Kind',
}

function labelFor(field: string): string {
  return FIELD_LABELS[field] ?? field.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)
}

// Comparable form of a value: numbers and numeric strings compare as numbers
// (SQLite and Postgres disagree on 5 vs '5.00'); objects by their JSON.
function canonical(v: unknown): string {
  if (isEmpty(v)) return '∅'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return String(Number(v))
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function clean(v: unknown): unknown {
  return isEmpty(v) ? null : v
}

export function diffChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  ignore: string[] = [],
): FieldChange[] {
  const skip = new Set([...IGNORED_FIELDS, ...ignore])
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => !skip.has(f))
  return fields
    .filter((f) => canonical(before[f]) !== canonical(after[f]))
    .map((f) => ({ field: f, label: labelFor(f), before: clean(before[f]), after: clean(after[f]) }))
}

export function snapshotValues(record: Record<string, unknown>, ignore: string[] = []): FieldValue[] {
  const skip = new Set([...IGNORED_FIELDS, ...ignore])
  return Object.entries(record)
    .filter(([f, v]) => !skip.has(f) && !isEmpty(v))
    .map(([f, v]) => ({ field: f, label: labelFor(f), value: v }))
}

interface AuditEntry {
  actor: Actor
  meta: RequestMeta
  action: AuditAction
  summary: string
  page?: string | null
  entityType?: string | null
  entityId?: string | null
  changes?: FieldChange[] | FieldValue[] | null
  viaGrace?: boolean
}

export async function writeAudit(e: AuditEntry): Promise<void> {
  const db = createAdminClient()
  const { error } = await db.from('audit_log').insert({
    occurred_at: new Date().toISOString(),
    user_id: e.actor.id,
    user_name: e.actor.name,
    action: e.action,
    page: e.page ?? null,
    entity_type: e.entityType ?? null,
    entity_id: e.entityId ?? null,
    summary: e.summary.slice(0, 500),
    changes: e.changes && e.changes.length ? e.changes : null,
    via_grace: !!e.viaGrace,
    ip: e.meta.ip,
    location: e.meta.location,
    user_agent: e.meta.userAgent,
  })
  // The change itself has already happened; a failed log write must not turn a
  // successful save into an error for the user, but it must be visible.
  if (error) console.error('Audit log write failed:', error, e.summary)
}

export interface ChangeContext {
  actor: Actor
  meta: RequestMeta
}

// Records a create/update/delete, working out the field changes from the record
// before and after. An update that changed nothing is not logged.
export async function auditChange(
  ctx: ChangeContext,
  c: {
    action: 'create' | 'update' | 'delete'
    page: string
    entityType: string
    entityId: string
    summary: string
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
    ignore?: string[]
    viaGrace?: boolean
  },
): Promise<void> {
  let changes: FieldChange[] | FieldValue[] = []
  if (c.action === 'update') {
    changes = diffChanges(c.before ?? {}, c.after ?? {}, c.ignore)
    if (changes.length === 0) return
  } else if (c.action === 'create') {
    changes = snapshotValues(c.after ?? {}, c.ignore)
  } else {
    changes = snapshotValues(c.before ?? {}, c.ignore)
  }
  await writeAudit({ ...ctx, action: c.action, summary: c.summary, page: c.page, entityType: c.entityType, entityId: c.entityId, changes, viaGrace: c.viaGrace })
}

// Reads one row by id, for before/after snapshots.
export async function loadRow(table: string, id: string): Promise<Record<string, unknown> | null> {
  const db = createAdminClient()
  const { data } = await db.from(table).select('*').eq('id', id).maybeSingle()
  return (data as Record<string, unknown> | null) ?? null
}
