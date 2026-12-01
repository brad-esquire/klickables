export const dynamic = 'force-dynamic'

import { getCommissionData } from '@/lib/commissions'
import CommissionsView from '@/components/admin/CommissionsView'

export default async function CommissionsPage() {
  const data = await getCommissionData()
  return <CommissionsView data={data} />
}
