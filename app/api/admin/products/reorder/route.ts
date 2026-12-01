import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange } from '@/lib/audit'

type ProductPos = { id: string; name: string; sort_order: number | null }

// Positions keyed by product name, so the audit diff lists only the products
// that moved: "Pancake Klicker: 3 → 1".
function positions(rows: ProductPos[]): Record<string, unknown> {
  return Object.fromEntries(rows.map((r) => [r.name || r.id, r.sort_order]))
}

export async function PATCH(req: NextRequest) {
  const g = await requireApi('products.edit')
  if (!g.ok) return g.response
  const { ctx } = g

  const { order } = await req.json() as { order: { id: string; sort_order: number }[] }
  if (!Array.isArray(order)) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })

  const db = createAdminClient()
  const { data: beforeRows } = await db.from('products').select('id, name, sort_order')

  // Update each product's sort_order individually — Supabase doesn't support
  // bulk updates with different values per row via the REST API.
  await Promise.all(
    order.map(({ id, sort_order }) =>
      db.from('products').update({ sort_order }).eq('id', id)
    )
  )

  const { data: afterRows } = await db.from('products').select('id, name, sort_order')
  await auditChange(ctx, {
    action: 'update', page: 'products', entityType: 'products', entityId: 'sort_order',
    summary: 'Product display order',
    before: positions((beforeRows ?? []) as ProductPos[]),
    after: positions((afterRows ?? []) as ProductPos[]),
  })

  return NextResponse.json({ ok: true })
}
