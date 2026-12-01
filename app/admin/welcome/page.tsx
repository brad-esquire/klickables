export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import Image from 'next/image'
import { getCurrentUser } from '@/lib/rbac'
import { signOut } from '@/lib/auth'
import PasswordForm from '@/components/admin/PasswordForm'

// First sign-in with a temporary password: choose your own before anything else.
export default async function WelcomePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/admin/login')
  if (!user.mustChangePassword) redirect('/admin')

  async function handleSignOut() {
    'use server'
    await signOut({ redirectTo: '/admin/login' })
  }

  return (
    <div className="min-h-screen bg-cream flex items-center justify-center px-4">
      <div className="bg-white rounded-3xl shadow-lg p-10 w-full max-w-md">
        <div className="mb-8">
          <Image src="/icon.png" alt="Klickables" width={56} height={56} className="mx-auto mb-3" unoptimized style={{ height: 'auto' }} />
          <h1 className="text-2xl font-black text-navy text-center">Choose your password</h1>
          <p className="text-navy/50 text-sm mt-2">
            Welcome, {user.name}. You signed in with a temporary password, so pick your own before you continue.
          </p>
        </div>
        <PasswordForm temporary />
        <form action={handleSignOut} className="mt-6 text-center">
          <button type="submit" className="text-sm text-navy/50 hover:text-purple cursor-pointer">Not you? Sign out</button>
        </form>
      </div>
    </div>
  )
}
