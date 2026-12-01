import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'

export async function GET() {
  const g = await requireApi('discounts.view')
  if (!g.ok) return g.response
  const db = createAdminClient()
  const { data } = await db.from('discount_codes').select('*').order('code' as never, { ascending: true })
  return NextResponse.json(data ?? [])
}

export async function POST(req: NextRequest) {
  const g = await requireApi('discounts.create')
  if (!g.ok) return g.response
  const { ctx } = g
  const body = await req.json()
  const db = createAdminClient()
  const { data, error } = await db.from('discount_codes').insert({ ...body, created_by: ctx.user.id }).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  const after = (await loadRow('discount_codes', data.id)) ?? data
  await auditChange(ctx, {
    action: 'create', page: 'discounts', entityType: 'discount_codes', entityId: data.id,
    summary: `Discount code ${after.code}`, after,
  })
  return NextResponse.json(data, { status: 201 })
}
