import type { Metadata } from 'next'
import CreateOrderForm from '@/components/admin/CreateOrderForm'
import { requirePage } from '@/lib/rbac'
import { cashHolderOptions, repOptions } from '@/lib/people'

export const metadata: Metadata = { title: 'New Order — Admin' }

export default async function NewOrderPage() {
  await requirePage('orders.create')
  const [reps, cash] = await Promise.all([repOptions(), cashHolderOptions()])
  return (
    <div>
      <h1 className="text-3xl font-black text-navy mb-8">New Order</h1>
      <CreateOrderForm repOptions={reps} cashOptions={cash} />
    </div>
  )
}
