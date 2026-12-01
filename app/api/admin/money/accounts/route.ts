import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange, loadRow } from '@/lib/audit'

export async function GET() {
  const g = await requireApi('money.view')
  if (!g.ok) return g.response
  const db = createAdminClient()
  const { data } = await db.from('money_accounts').select('*').order('sort_order').order('name')
  return NextResponse.json(data ?? [])
}

export async function POST(req: NextRequest) {
  const g = await requireApi('money.create')
  if (!g.ok) return g.response
  const { ctx } = g
  const { name, kind, holder, default_fee_rate, default_fee_fixed, sort_order } = await req.json()
  if (!name?.trim() || !kind || !['digital', 'cash', 'external'].includes(kind)) {
    return NextResponse.json({ error: 'Invalid account data' }, { status: 400 })
  }
  if ((kind === 'cash' || kind === 'external') && !holder?.trim()) {
    return NextResponse.json({ error: 'Holder name required for cash and external accounts' }, { status: 400 })
  }
  const db = createAdminClient()
  const { data, error } = await db.from('money_accounts').insert({
    name: name.trim(),
    kind,
    holder: holder?.trim() || null,
    default_fee_rate: Number(default_fee_rate) || 0,
    default_fee_fixed: Number(default_fee_fixed) || 0,
    sort_order: Number(sort_order) || 100,
    created_by: ctx.user.id,
  }).select().single()
  if (error) return NextResponse.json({ error: 'Failed to create account' }, { status: 500 })
  const after = (await loadRow('money_accounts', data.id)) ?? data
  await auditChange(ctx, {
    action: 'create', page: 'money', entityType: 'money_accounts', entityId: data.id,
    summary: `Money account: ${after.name}`, after,
  })
  return NextResponse.json(data, { status: 201 })
}
