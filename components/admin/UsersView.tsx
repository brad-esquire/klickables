'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, X } from 'lucide-react'
import Button from '@/components/ui/Button'

const inputCls = 'w-full border-2 border-gray-200 rounded-xl px-4 py-2.5 focus:outline-none focus:border-purple text-sm'
const labelCls = 'block text-sm font-bold text-navy mb-1.5'
const thCls = 'px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide text-left'
const smallBtn = 'text-xs font-bold text-navy border border-gray-200 rounded-lg px-3 py-2 hover:border-navy/40 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'

export interface UserItem {
  id: string
  name: string
  email: string
  role_id: string
  role_name: string
  role_key: string
  active: boolean
  must_change_password: boolean
  last_sign_in: string
}

interface RoleOption { id: string; key: string; name: string }

interface Props {
  meId: string
  users: UserItem[]
  roles: RoleOption[]
  perms: { create: boolean; edit: boolean; delete: boolean }
}

type Dialog =
  | { kind: 'add'; name: string; email: string; roleId: string }
  | { kind: 'edit'; user: UserItem; name: string; email: string; roleId: string }
  | { kind: 'password'; title: string; name: string; password: string }

function statusOf(u: UserItem): { label: string; cls: string } {
  if (!u.active) return { label: 'Deactivated', cls: 'bg-gray-100 text-gray-600' }
  if (u.must_change_password) return { label: 'Must set password', cls: 'bg-orange-50 text-orange-800' }
  return { label: 'Active', cls: 'bg-emerald-50 text-emerald-800' }
}

async function errorFrom(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null)
  return (body as { error?: string } | null)?.error ?? fallback
}

export default function UsersView({ meId, users, roles, perms }: Props) {
  const router = useRouter()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState(false)

  const defaultRole = roles.find((r) => r.key === 'user')?.id ?? roles[0]?.id ?? ''

  function open(d: Dialog) {
    setDialog(d)
    setError('')
    setNotice('')
    setCopied(false)
  }

  async function createUser() {
    if (dialog?.kind !== 'add') return
    if (!dialog.name.trim()) { setError('Enter their name.'); return }
    if (!dialog.email.trim()) { setError('Enter their email.'); return }
    setSaving(true)
    setError('')
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: dialog.name, email: dialog.email, role_id: dialog.roleId }),
    })
    setSaving(false)
    if (!res.ok) { setError(await errorFrom(res, 'Failed to create the user. Please try again.')); return }
    const { user, tempPassword } = await res.json()
    open({ kind: 'password', title: 'User created', name: user.name, password: tempPassword })
    setNotice(`${user.name} can now sign in with the temporary password. Recorded in the Audit Log.`)
    router.refresh()
  }

  async function saveEdit() {
    if (dialog?.kind !== 'edit') return
    if (!dialog.name.trim()) { setError('Enter their name.'); return }
    setSaving(true)
    setError('')
    const res = await fetch(`/api/admin/users/${dialog.user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: dialog.name, email: dialog.email, role_id: dialog.roleId }),
    })
    setSaving(false)
    if (!res.ok) { setError(await errorFrom(res, 'Failed to save. Please try again.')); return }
    setDialog(null)
    setNotice(`Saved ${dialog.name.trim()}. Recorded in the Audit Log.`)
    router.refresh()
  }

  async function setActive(u: UserItem, active: boolean) {
    if (!active && !confirm(`Deactivate ${u.name}? They won't be able to sign in. Their history stays in the Audit Log.`)) return
    setSaving(true)
    setError('')
    const res = active
      ? await fetch(`/api/admin/users/${u.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active: true }),
        })
      : await fetch(`/api/admin/users/${u.id}`, { method: 'DELETE' })
    setSaving(false)
    if (!res.ok) { setError(await errorFrom(res, 'Failed to save. Please try again.')); return }
    setDialog(null)
    setNotice(active ? `${u.name} is active again.` : `${u.name} has been deactivated.`)
    router.refresh()
  }

  async function resetPassword(u: UserItem) {
    if (!confirm(`Reset ${u.name}'s password? Their current password stops working and they'll choose a new one when they sign in with the temporary password.`)) return
    setNotice('')
    const res = await fetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset_password' }),
    })
    if (!res.ok) { alert(await errorFrom(res, 'Failed to reset the password.')); return }
    const { tempPassword } = await res.json()
    open({ kind: 'password', title: 'Password reset', name: u.name, password: tempPassword })
    router.refresh()
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-black text-navy">Users</h1>
          <p className="text-navy/50 text-sm mt-1">Everyone who can sign in to the admin.</p>
        </div>
        {perms.create && (
          <Button onClick={() => open({ kind: 'add', name: '', email: '', roleId: defaultRole })}>
            <Plus size={16} className="mr-1.5" />Add user
          </Button>
        )}
      </div>

      {notice && (
        <div role="status" className="mb-6 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl px-4 py-3 text-sm font-semibold">{notice}</div>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]">
            <thead>
              <tr className="border-b border-gray-100">
                <th className={thCls}>Name</th>
                <th className={thCls}>Role</th>
                <th className={thCls}>Status</th>
                <th className={thCls}>Last sign-in</th>
                <th className="px-5 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {users.map((u) => {
                const status = statusOf(u)
                return (
                  <tr key={u.id} className={`hover:bg-gray-50/50 ${u.active ? '' : 'opacity-70'}`}>
                    <td className="px-5 py-3.5">
                      <p className="text-sm font-bold text-navy">{u.name}{u.id === meId && <span className="ml-1.5 text-xs font-semibold text-navy/40">(you)</span>}</p>
                      <p className="text-xs text-navy/50">{u.email}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${u.role_key === 'admin' ? 'bg-navy text-white' : 'bg-purple/10 text-purple'}`}>{u.role_name}</span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${status.cls}`}>{status.label}</span>
                    </td>
                    <td className="px-5 py-3.5 text-sm text-navy/60 whitespace-nowrap">{u.last_sign_in}</td>
                    <td className="px-5 py-2.5 text-right whitespace-nowrap">
                      {perms.edit && (
                        <>
                          <button
                            onClick={() => open({ kind: 'edit', user: u, name: u.name, email: u.email, roleId: u.role_id })}
                            className={smallBtn}
                          >
                            Edit
                          </button>
                          {u.active && (
                            <button onClick={() => resetPassword(u)} className={`ml-2 ${smallBtn}`}>Reset password</button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-4 border-t border-gray-100 text-xs text-navy/50 space-y-1">
          <p>Every active user can be picked as a <strong className="text-navy">sales rep</strong> or <strong className="text-navy">cash holder</strong> on an order, and earns commission on the orders they&apos;re credited with.</p>
          <p>People are deactivated rather than deleted, so their history in the Audit Log stays attached to their name. You can&apos;t deactivate yourself or the last Admin.</p>
        </div>
      </div>

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDialog(null)} />
          <div role="dialog" aria-modal="true" aria-labelledby="user-dialog-title" className="relative bg-white rounded-2xl shadow-xl p-6 w-full max-w-md">
            <div className="flex items-center justify-between mb-5">
              <h2 id="user-dialog-title" className="text-lg font-black text-navy">
                {dialog.kind === 'add' ? 'Add user' : dialog.kind === 'edit' ? `Edit ${dialog.user.name}` : dialog.title}
              </h2>
              <button onClick={() => setDialog(null)} aria-label="Close" className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X size={20} />
              </button>
            </div>

            {dialog.kind === 'password' ? (
              <div className="space-y-4">
                <div>
                  <label htmlFor="temp-password" className={labelCls}>Temporary password for {dialog.name}</label>
                  <div className="flex gap-2">
                    <input
                      id="temp-password"
                      type="text"
                      readOnly
                      value={dialog.password}
                      onFocus={(e) => e.target.select()}
                      className={`${inputCls} bg-gray-50 font-mono`}
                    />
                    <Button variant="outline" size="sm" onClick={() => copy(dialog.password)} className="shrink-0">
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                  <p className="text-xs text-navy/50 mt-1.5">Send it to them yourself. They&apos;ll choose their own password the first time they sign in.</p>
                  <p className="text-xs text-navy/50 mt-1">This is the only time it&apos;s shown.</p>
                </div>
                <div className="flex justify-end">
                  <Button size="sm" onClick={() => setDialog(null)}>Done</Button>
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="user-name" className={labelCls}>Name</label>
                    <input
                      id="user-name"
                      type="text"
                      value={dialog.name}
                      onChange={(e) => { setDialog({ ...dialog, name: e.target.value }); setError('') }}
                      placeholder="e.g. Jordan"
                      className={inputCls}
                      autoFocus
                    />
                  </div>
                  <div>
                    <label htmlFor="user-email" className={labelCls}>Email</label>
                    <input
                      id="user-email"
                      type="email"
                      value={dialog.email}
                      onChange={(e) => { setDialog({ ...dialog, email: e.target.value }); setError('') }}
                      placeholder="name@example.com"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="user-role" className={labelCls}>Role</label>
                    <select
                      id="user-role"
                      value={dialog.roleId}
                      onChange={(e) => setDialog({ ...dialog, roleId: e.target.value })}
                      disabled={dialog.kind === 'edit' && dialog.user.id === meId}
                      className={inputCls}
                    >
                      {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                    {dialog.kind === 'add' && (
                      <p className="text-xs text-navy/50 mt-1.5">They&apos;ll appear as a sales rep and cash holder option on orders straight away.</p>
                    )}
                    {dialog.kind === 'edit' && dialog.user.id === meId && (
                      <p className="text-xs text-navy/50 mt-1.5">You can&apos;t change your own role.</p>
                    )}
                  </div>
                  {dialog.kind === 'add' && (
                    <p className="text-xs text-navy/50">A temporary password is created when you save. You&apos;ll see it once, to send to them.</p>
                  )}
                  {dialog.kind === 'edit' && dialog.user.id !== meId && (perms.delete || !dialog.user.active) && (
                    <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-4">
                      <p className="text-xs text-navy/50">
                        {dialog.user.active ? 'Deactivated people can’t sign in. Their history is kept.' : 'This person is deactivated and can’t sign in.'}
                      </p>
                      <button
                        onClick={() => setActive(dialog.user, !dialog.user.active)}
                        disabled={saving}
                        className={`${smallBtn} shrink-0 ${dialog.user.active ? 'text-red-600 hover:border-red-300' : ''}`}
                      >
                        {dialog.user.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </div>
                  )}
                  {error && <p className="text-red-500 text-sm">{error}</p>}
                </div>
                <div className="flex gap-3 mt-6">
                  <Button variant="outline" size="sm" onClick={() => setDialog(null)} className="flex-1">Cancel</Button>
                  <Button size="sm" onClick={dialog.kind === 'add' ? createUser : saveEdit} disabled={saving} className="flex-1">
                    {saving ? 'Saving…' : dialog.kind === 'add' ? 'Create user' : 'Save changes'}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
