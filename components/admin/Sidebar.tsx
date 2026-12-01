'use client'

import { useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import {
  LayoutDashboard, Package, ShoppingBag, Tag, Settings, LogOut, ClipboardList, Receipt, Wallet,
  Calculator, HandCoins, Users, ShieldCheck, ScrollText, Menu, X, type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PermissionKey } from '@/lib/permissions'

interface NavLink {
  href: string
  label: string
  icon: LucideIcon
  exact?: boolean
  // Shown when the person holds any of these.
  needs: PermissionKey[]
}

const mainLinks: NavLink[] = [
  { href: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true, needs: ['dashboard.view'] },
  { href: '/admin/products', label: 'Products', icon: Package, needs: ['products.view'] },
  { href: '/admin/orders', label: 'Orders', icon: ShoppingBag, needs: ['orders.view'] },
  { href: '/admin/production', label: 'Production', icon: ClipboardList, needs: ['production.view'] },
  { href: '/admin/expenses', label: 'Expenses', icon: Receipt, needs: ['expenses.view'] },
  { href: '/admin/money', label: 'Money', icon: Wallet, needs: ['money.view'] },
  { href: '/admin/commissions', label: 'Commissions', icon: HandCoins, needs: ['commissions_all.view', 'commissions.view'] },
  { href: '/admin/accounting', label: 'Accounting', icon: Calculator, needs: ['accounting.view'] },
  { href: '/admin/discounts', label: 'Discounts', icon: Tag, needs: ['discounts.view'] },
  { href: '/admin/settings', label: 'Settings', icon: Settings, needs: ['settings.view'] },
]

const accessLinks: NavLink[] = [
  { href: '/admin/users', label: 'Users', icon: Users, needs: ['users.view'] },
  { href: '/admin/roles', label: 'Roles & Permissions', icon: ShieldCheck, needs: ['roles.view'] },
  { href: '/admin/audit', label: 'Audit Log', icon: ScrollText, needs: ['audit.view'] },
]

export interface SidebarUser {
  name: string
  roleName: string
  permissions: PermissionKey[]
}

function NavContent({ user, onNavigate }: { user: SidebarUser; onNavigate?: () => void }) {
  const pathname = usePathname()
  const visible = (links: NavLink[]) => links.filter((l) => l.needs.some((p) => user.permissions.includes(p)))
  // Someone who can only see their own figures gets "My Commission".
  const ownOnly = !user.permissions.includes('commissions_all.view')
  const main = visible(mainLinks).map((l) => (l.href === '/admin/commissions' && ownOnly ? { ...l, label: 'My Commission' } : l))
  const access = visible(accessLinks)

  const renderLink = ({ href, label, icon: Icon, exact }: NavLink) => {
    const active = exact ? pathname === href : pathname.startsWith(href)
    return (
      <Link
        key={href}
        href={href}
        onClick={onNavigate}
        className={cn(
          'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors',
          active ? 'bg-pink text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'
        )}
      >
        <Icon size={18} />
        {label}
      </Link>
    )
  }

  return (
    <>
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {main.map(renderLink)}
        {access.length > 0 && (
          <>
            <p className="px-3 pt-4 pb-1 text-[11px] font-black uppercase tracking-wider text-white/50">Access</p>
            {access.map(renderLink)}
          </>
        )}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-1">
        <Link
          href="/admin/account"
          onClick={onNavigate}
          className={cn(
            'block px-3 py-2 rounded-xl transition-colors',
            pathname.startsWith('/admin/account') ? 'bg-white/10' : 'hover:bg-white/10'
          )}
        >
          <p className="text-sm font-bold text-white truncate">{user.name}</p>
          <p className="text-xs text-white/60">{user.roleName} · My account</p>
        </Link>
        <button
          onClick={() => signOut({ callbackUrl: '/admin/login' })}
          className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-white/70 hover:bg-white/10 hover:text-white w-full transition-colors"
        >
          <LogOut size={18} />
          Sign Out
        </button>
      </div>
    </>
  )
}

const Brand = () => (
  <div className="flex items-center gap-2">
    <Image src="/icon.png" alt="Klickables" width={32} height={32} unoptimized style={{ height: 'auto' }} />
    <div>
      <p className="font-black text-sm">Klickables</p>
      <p className="text-white/50 text-xs">Admin</p>
    </div>
  </div>
)

export default function AdminSidebar({ user }: { user: SidebarUser }) {
  const pathname = usePathname()
  // The drawer remembers the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname
  const close = () => setOpenOn(null)

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden md:flex w-56 bg-navy text-white flex-col min-h-screen sticky top-0">
        <div className="p-5 border-b border-white/10">
          <Brand />
        </div>
        <NavContent user={user} />
      </aside>

      {/* Mobile top bar */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between bg-navy text-white px-4 py-3">
        <Brand />
        <button
          onClick={() => setOpenOn(pathname)}
          aria-label="Open menu"
          className="p-2 -mr-2 rounded-lg hover:bg-white/10 transition-colors"
        >
          <Menu size={24} />
        </button>
      </header>

      {/* Mobile drawer */}
      {open && (
        <div className="md:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/50" onClick={close} aria-hidden />
          <aside className="absolute left-0 top-0 h-full w-64 max-w-[80%] bg-navy text-white flex flex-col shadow-xl">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <Brand />
              <button onClick={close} aria-label="Close menu" className="p-2 -mr-2 rounded-lg hover:bg-white/10 transition-colors">
                <X size={24} />
              </button>
            </div>
            <NavContent user={user} onNavigate={close} />
          </aside>
        </div>
      )}
    </>
  )
}
