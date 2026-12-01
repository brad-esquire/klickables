import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase'
import { requireApi } from '@/lib/rbac'
import { auditChange } from '@/lib/audit'
import { listRoleDetails } from '@/lib/adminUsers'

export async function GET() {
  const g = await requireApi('roles.view')
  if (!g.ok) return g.response
  return NextResponse.json(await listRoleDetails())
}

function slugify(name: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'role'
}

// A new custom role starts with no permissions.
export async function POST(req: NextRequest) {
  const g = await requireApi('roles.create')
  if (!g.ok) return g.response
  const { ctx } = g
  const body = (await req.json().catch(() => null)) as { name?: unknown; description?: unknown } | null
  const name = String(body?.name ?? '').trim()
  const description = String(body?.description ?? '').trim() || null
  if (!name) return NextResponse.json({ error: 'Enter a name for the role.' }, { status: 400 })
  if (name.length > 40) return NextResponse.json({ error: 'Keep the role name under 40 characters.' }, { status: 400 })

  const db = createAdminClient()
  const { data: existing } = await db.from('roles').select('key, name, sort_order')
  const rows = (existing ?? []) as { key: string; name: string; sort_order: number }[]
  if (rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
    return NextResponse.json({ error: `There's already a role called ${name}.` }, { status: 409 })
  }
  const base = slugify(name)
  const keys = new Set(rows.map((r) => r.key))
  let key = base
  for (let i = 2; keys.has(key); i++) key = `${base}_${i}`
  const sortOrder = rows.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), 0) + 1

  const { data, error } = await db.from('roles')
    .insert({ key, name, description, is_system: false, sort_order: sortOrder })
    .select('id').single()
  if (error || !data) return NextResponse.json({ error: 'Failed to create the role. Please try again.' }, { status: 500 })
  const id = (data as { id: string }).id
  await auditChange(ctx, {
    action: 'create', page: 'roles', entityType: 'roles', entityId: id,
    summary: `${name} role`, after: { name, key, description },
  })
  const role = (await listRoleDetails()).find((r) => r.id === id)
  return NextResponse.json(role ?? { id, key, name }, { status: 201 })
}
