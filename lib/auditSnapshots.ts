// Readable before/after snapshots for the audit trail. Records with child rows
// (order items, product variants) fold the children into one text field, so a
// change to them shows up in the log as a single "Items" / "Variants" line.

import 'server-only'
import { createAdminClient } from './supabase'
import { getPeople, personLabel } from './people'

export function shortOrderId(id: string): string {
  return id.slice(0, 8).toUpperCase()
}

export function money(n: unknown): string {
  const v = Number(n)
  return `$${(Number.isFinite(v) ? v : 0).toFixed(2)}`
}

export async function personName(handle: unknown): Promise<string> {
  return typeof handle === 'string' && handle ? personLabel(await getPeople(), handle) : 'someone'
}

interface ItemRow {
  product_name: string | null
  variant_label: string | null
  quantity: number | null
  personalization_text?: string | null
}

function describeItems(items: ItemRow[]): string {
  return items
    .map((i) => {
      const label = i.variant_label ? ` (${i.variant_label})` : ''
      const text = i.personalization_text ? ` “${i.personalization_text}”` : ''
      return `${i.quantity ?? 1}× ${i.product_name ?? 'Item'}${label}${text}`
    })
    .join('; ')
}

// The order row plus its items as one string, e.g.
// "2× Pancake Klicker (White / S); 1× Cosmic Klicker".
export async function orderSnapshot(id: string): Promise<Record<string, unknown> | null> {
  const db = createAdminClient()
  const [{ data: order }, { data: items }] = await Promise.all([
    db.from('orders').select('*').eq('id', id).maybeSingle(),
    db.from('order_items').select('product_name, variant_label, quantity, personalization_text').eq('order_id', id),
  ])
  if (!order) return null
  return { ...(order as Record<string, unknown>), items: describeItems((items ?? []) as ItemRow[]) }
}

interface VariantRow {
  variant_name: string | null
  color: string | null
  price: number | null
  stock: number | null
  sku: string | null
  active: boolean | number | null
  sort_order: number | null
}

function describeVariants(variants: VariantRow[]): string {
  return [...variants]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((v) => {
      const name = [v.variant_name, v.color].filter(Boolean).join(' / ') || 'Default'
      const parts = [money(v.price), `stock ${v.stock ?? 0}`]
      if (v.sku) parts.push(`SKU ${v.sku}`)
      if (!v.active) parts.push('hidden')
      return `${name}: ${parts.join(', ')}`
    })
    .join('; ')
}

// The product row plus its variants as one string.
export async function productSnapshot(id: string): Promise<Record<string, unknown> | null> {
  const db = createAdminClient()
  const [{ data: product }, { data: variants }] = await Promise.all([
    db.from('products').select('*').eq('id', id).maybeSingle(),
    db.from('product_variants').select('variant_name, color, price, stock, sku, active, sort_order').eq('product_id', id),
  ])
  if (!product) return null
  return { ...(product as Record<string, unknown>), variants: describeVariants((variants ?? []) as VariantRow[]) }
}

const EVENT_LABELS: Record<string, string> = {
  payment_captured: 'Payment',
  postage_cost: 'Postage',
  stripe_fee: 'Stripe fee',
  refund_issued: 'Refund',
}

export function paymentEventLabel(type: unknown): string {
  return (typeof type === 'string' && EVENT_LABELS[type]) || 'Payment entry'
}

const KIND_LABELS: Record<string, string> = {
  transfer: 'Transfer', reimbursement: 'Reimbursement', adjustment: 'Adjustment', expense: 'Expense', sale: 'Sale',
}

// "Ledger entry: Cash to bank, $40.00"
export function ledgerSummary(row: Record<string, unknown>): string {
  const what = (typeof row.description === 'string' && row.description.trim())
    || (typeof row.kind === 'string' && (KIND_LABELS[row.kind] ?? row.kind))
    || 'entry'
  return `Ledger entry: ${what}, ${money(row.amount)}`
}
