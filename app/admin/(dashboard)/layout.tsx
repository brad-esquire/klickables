import { redirect } from 'next/navigation'
import AdminSidebar from '@/components/admin/Sidebar'
import { getCurrentUser } from '@/lib/rbac'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  // No account (or deactivated, or a session from before individual logins).
  if (!user) redirect('/admin/login')
  // A temporary password must be replaced before anything else.
  if (user.mustChangePassword) redirect('/admin/welcome')

  return (
    <div className="min-h-screen md:flex bg-gray-50">
      <AdminSidebar user={{ name: user.name, roleName: user.roleName, permissions: user.permissions }} />
      <main className="flex-1 p-4 md:p-8 overflow-y-auto">{children}</main>
    </div>
  )
}
