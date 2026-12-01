import Link from 'next/link'
import { ShieldOff } from 'lucide-react'

export default function NoAccessPage() {
  return (
    <div className="max-w-lg">
      <div className="bg-white rounded-2xl p-8 shadow-sm border border-gray-100 text-center">
        <ShieldOff size={36} className="mx-auto text-navy/30" />
        <h1 className="text-2xl font-black text-navy mt-3">No access</h1>
        <p className="text-navy/60 text-sm mt-2">
          Your role doesn&apos;t include this page. If you need it, ask an Admin to update your role on Roles &amp; Permissions.
        </p>
        <Link href="/admin/account" className="inline-block mt-5 text-sm font-bold text-purple hover:underline">Go to my account</Link>
      </div>
    </div>
  )
}
