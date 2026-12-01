export const dynamic = 'force-dynamic'

import { requirePage, can, getGraceMinutes } from '@/lib/rbac'
import { listRoleDetails } from '@/lib/adminUsers'
import RolesView from '@/components/admin/RolesView'

export default async function RolesPage() {
  const me = await requirePage('roles.view')
  const [roles, grace] = await Promise.all([listRoleDetails(), getGraceMinutes()])
  return (
    <RolesView
      roles={roles}
      grace={grace}
      perms={{ create: can(me, 'roles.create'), edit: can(me, 'roles.edit'), delete: can(me, 'roles.delete') }}
    />
  )
}
