export const dynamic = 'force-dynamic'

import { requirePage, can } from '@/lib/rbac'
import { listRoles, listUsers } from '@/lib/adminUsers'
import UsersView from '@/components/admin/UsersView'

function lastSignIn(v: string | null): string {
  if (!v) return 'Never'
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

export default async function UsersPage() {
  const me = await requirePage('users.view')
  const [users, roles] = await Promise.all([listUsers(), listRoles()])
  return (
    <UsersView
      meId={me.id}
      users={users.map((u) => ({ ...u, last_sign_in: lastSignIn(u.last_login_at) }))}
      roles={roles}
      perms={{ create: can(me, 'users.create'), edit: can(me, 'users.edit'), delete: can(me, 'users.delete') }}
    />
  )
}
