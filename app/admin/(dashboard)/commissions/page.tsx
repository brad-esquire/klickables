export const dynamic = 'force-dynamic'

import { getCommissionData } from '@/lib/commissions'
import { can, requirePage } from '@/lib/rbac'
import CommissionsView from '@/components/admin/CommissionsView'

export default async function CommissionsPage() {
  const user = await requirePage(['commissions_all.view', 'commissions.view'])
  // Without "all reps" access a person sees only their own figures and payments.
  const seeAll = can(user, 'commissions_all.view')
  const data = await getCommissionData(seeAll ? undefined : user.handle)
  return (
    <CommissionsView
      data={data}
      ownOnly={!seeAll}
      canCreate={can(user, 'commissions_all.create')}
      canEdit={can(user, 'commissions_all.edit') || can(user, 'commissions_all.create')}
      canDelete={can(user, 'commissions_all.delete')}
    />
  )
}
