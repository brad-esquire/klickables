export const dynamic = 'force-dynamic'

import { requirePage } from '@/lib/rbac'
import PasswordForm from '@/components/admin/PasswordForm'

export default async function AccountPage() {
  const user = await requirePage(null)
  const details: [string, string][] = [
    ['Name', user.name],
    ['Email', user.email],
    ['Role', user.roleName],
  ]

  return (
    <div className="max-w-2xl">
      <div className="mb-8">
        <h1 className="text-3xl font-black text-navy">My account</h1>
        <p className="text-navy/50 text-sm mt-1">To change your name, email or role, ask someone who manages Users.</p>
      </div>

      <div className="space-y-6">
        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <h2 className="font-black text-navy text-sm uppercase tracking-wide px-5 pt-5 pb-2">Details</h2>
          <dl className="divide-y divide-gray-50">
            {details.map(([label, value]) => (
              <div key={label} className="grid grid-cols-[120px_1fr] gap-4 px-5 py-3 text-sm">
                <dt className="font-bold text-navy/50">{label}</dt>
                <dd className="font-semibold text-navy break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
          <h2 className="font-black text-navy text-sm uppercase tracking-wide mb-4">Change password</h2>
          <PasswordForm temporary={false} />
        </section>
      </div>
    </div>
  )
}
