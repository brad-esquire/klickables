'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Button from '@/components/ui/Button'
import {
  ACTIONS, ACTION_LABELS, LOCKED_ADMIN_PERMISSIONS, PAGES, normalizePermissions, perm,
  type Action, type PageKey,
} from '@/lib/permissions'

const thCls = 'px-2 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide text-center'

interface RoleItem {
  id: string
  key: string
  name: string
  description: string | null
  is_system: boolean
  permissions: string[]
  people: string[]
  assigned: number
}

interface Props {
  roles: RoleItem[]
  grace: number
  perms: { create: boolean; edit: boolean; delete: boolean }
}

function graceLabel(g: number): string {
  if (g <= 0) return 'off'
  if (g % 60 === 0) return `${g / 60} hr${g === 60 ? '' : 's'}`
  return `${g} min`
}

function peopleLabel(names: string[]): string {
  if (names.length === 0) return 'Nobody yet'
  const shown = names.length > 4 ? `${names.slice(0, 4).join(', ')}…` : names.join(', ')
  return `${names.length} ${names.length === 1 ? 'person' : 'people'}: ${shown}`
}

async function errorFrom(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null)
  return (body as { error?: string } | null)?.error ?? fallback
}

export default function RolesView({ roles, grace, perms }: Props) {
  const router = useRouter()
  const [selectedId, setSelectedId] = useState(roles[0]?.id ?? '')
  const [drafts, setDrafts] = useState<Record<string, string[]>>({})
  const [graceInput, setGraceInput] = useState(String(grace))
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const role = roles.find((r) => r.id === selectedId) ?? roles[0]
  const current = new Set(role ? drafts[role.id] ?? role.permissions : [])
  const dirty = !!role && !!drafts[role.id]
  const isAdminRole = role?.key === 'admin'
  const locked = new Set<string>(isAdminRole ? LOCKED_ADMIN_PERMISSIONS : [])

  function say(msg: string) { setNotice(msg); setError('') }
  function fail(msg: string) { setError(msg); setNotice('') }

  function toggle(page: PageKey, action: Action) {
    if (!role) return
    const set = new Set(current)
    const key = perm(page, action)
    if (set.has(key)) {
      set.delete(key)
      // Turning off View hides the page, so its other actions go too.
      if (action === 'view') for (const a of ACTIONS) if (!locked.has(perm(page, a))) set.delete(perm(page, a))
    } else {
      set.add(key)
    }
    const next = normalizePermissions(set)
    const same = next.length === role.permissions.length && next.every((k) => role.permissions.includes(k))
    setDrafts((d) => {
      const copy = { ...d }
      if (same) delete copy[role.id]
      else copy[role.id] = next
      return copy
    })
    setNotice('')
  }

  async function savePermissions() {
    if (!role) return
    setSaving(true)
    const res = await fetch(`/api/admin/roles/${role.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permissions: [...current] }),
    })
    setSaving(false)
    if (!res.ok) { fail(await errorFrom(res, 'Failed to save. Please try again.')); return }
    setDrafts((d) => { const copy = { ...d }; delete copy[role.id]; return copy })
    say(`${role.name} role saved. The change is recorded in the Audit Log.`)
    router.refresh()
  }

  async function saveGrace() {
    const n = Number(graceInput)
    if (graceInput.trim() === '' || !Number.isInteger(n) || n < 0 || n > 1440) {
      fail('Enter a whole number of minutes from 0 to 1440 (24 hours).')
      return
    }
    setSaving(true)
    const res = await fetch('/api/admin/roles/grace', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minutes: n }),
    })
    setSaving(false)
    if (!res.ok) { fail(await errorFrom(res, 'Failed to save. Please try again.')); return }
    say(n === 0 ? 'Grace period turned off. Recorded in the Audit Log.' : `Grace period set to ${n} minutes. Recorded in the Audit Log.`)
    router.refresh()
  }

  async function addRole() {
    if (!newName.trim()) { fail('Enter a name for the role.'); return }
    setSaving(true)
    const res = await fetch('/api/admin/roles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    })
    setSaving(false)
    if (!res.ok) { fail(await errorFrom(res, 'Failed to create the role. Please try again.')); return }
    const created = await res.json()
    setAdding(false)
    setNewName('')
    setSelectedId(created.id)
    say(`${created.name} role added with no permissions. Tick what it can do, then save.`)
    router.refresh()
  }

  async function deleteRole() {
    if (!role) return
    if (!confirm(`Delete the ${role.name} role? This can't be undone.`)) return
    setSaving(true)
    const res = await fetch(`/api/admin/roles/${role.id}`, { method: 'DELETE' })
    setSaving(false)
    if (!res.ok) { fail(await errorFrom(res, 'Failed to delete the role.')); return }
    setSelectedId(roles[0]?.id ?? '')
    say(`${role.name} role deleted. Recorded in the Audit Log.`)
    router.refresh()
  }

  const savedGrace = graceLabel(grace)

  return (
    <div className="max-w-5xl">
      <div className="mb-8">
        <h1 className="text-3xl font-black text-navy">Roles &amp; Permissions</h1>
        <p className="text-navy/50 text-sm mt-1">
          Choose what each role can do on every page. Each person has one role. Changes take effect on their next click, without signing out.
        </p>
      </div>

      {notice && (
        <div role="status" className="mb-6 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl px-4 py-3 text-sm font-semibold">{notice}</div>
      )}
      {error && (
        <div role="alert" className="mb-6 bg-red-50 text-red-700 border border-red-200 rounded-xl px-4 py-3 text-sm font-semibold">{error}</div>
      )}

      <div className="space-y-6">
        {/* Grace period */}
        <section aria-labelledby="grace-title" className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[260px]">
            <h2 id="grace-title" className="font-black text-navy">Grace period for fixing mistakes</h2>
            <p className="text-sm text-navy/60 mt-1">
              Anyone who can <strong className="text-navy">Create</strong> on a page can edit the entries they created themselves for this long, even without Edit permission. Edits made this way are marked in the Audit Log.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <label htmlFor="grace-mins" className="text-sm font-bold text-navy">Minutes</label>
            <input
              id="grace-mins"
              type="number"
              min={0}
              max={1440}
              step={5}
              value={graceInput}
              onChange={(e) => { setGraceInput(e.target.value); setNotice('') }}
              disabled={!perms.edit}
              className="w-24 border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold text-navy focus:outline-none focus:border-purple"
            />
            {perms.edit && (
              <Button variant="outline" size="sm" onClick={saveGrace} disabled={saving}>Save</Button>
            )}
          </div>
          <p className="basis-full text-xs text-navy/50">Set to 0 to turn the grace period off. Only Admins can change it.</p>
        </section>

        <div className="flex flex-col lg:flex-row gap-5 items-start">
          {/* Roles */}
          <section aria-label="Roles" className="w-full lg:w-64 shrink-0 bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <h2 className="px-4 py-3.5 text-xs font-black text-navy uppercase tracking-wide bg-gray-50 border-b border-gray-100">Roles</h2>
            {roles.map((r) => {
              const active = r.id === role?.id
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => { setSelectedId(r.id); setNotice(''); setError('') }}
                  aria-pressed={active}
                  className={`w-full flex items-center justify-between gap-2 px-4 py-3 min-h-14 border-b border-gray-50 text-left cursor-pointer text-navy ${active ? 'bg-purple/10 shadow-[inset_3px_0_0_var(--color-purple)]' : 'bg-white hover:bg-gray-50'}`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-bold">{r.name}{drafts[r.id] && <span className="text-pink" aria-label="unsaved changes"> •</span>}</span>
                    <span className="block text-xs text-navy/50 truncate">{peopleLabel(r.people)}</span>
                  </span>
                  {r.is_system && (
                    <span className="shrink-0 text-[10px] font-black uppercase tracking-wide bg-purple/10 text-purple px-2 py-0.5 rounded-full">System</span>
                  )}
                </button>
              )
            })}
            {perms.create && (
              <div className="px-4 py-3">
                {adding ? (
                  <div className="space-y-2">
                    <label htmlFor="new-role" className="sr-only">Role name</label>
                    <input
                      id="new-role"
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') addRole() }}
                      placeholder="e.g. Packer"
                      autoFocus
                      className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-purple"
                    />
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" className="flex-1" onClick={() => { setAdding(false); setNewName('') }}>Cancel</Button>
                      <Button size="sm" className="flex-1" onClick={addRole} disabled={saving}>Add</Button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="w-full min-h-10 border border-dashed border-gray-300 rounded-xl text-sm font-bold text-purple hover:border-purple cursor-pointer"
                  >
                    + Add role
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Matrix */}
          {role && (
            <section aria-label="Permissions" className="flex-1 min-w-0 w-full bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-gray-50 border-b border-gray-100">
                <div>
                  <h2 className="font-black text-navy">{role.name} role</h2>
                  <p className="text-xs text-navy/50">{role.description || (role.is_system ? '' : 'A custom role.')}</p>
                </div>
                <div className="flex items-center gap-2">
                  {dirty && <span className="text-xs font-bold text-pink">Unsaved changes</span>}
                  {perms.delete && !role.is_system && (
                    <Button variant="ghost" size="sm" onClick={deleteRole} disabled={saving} className="text-red-600">Delete role</Button>
                  )}
                  {perms.edit && (
                    <Button variant="secondary" size="sm" onClick={savePermissions} disabled={saving || !dirty}>
                      {saving ? 'Saving…' : 'Save permissions'}
                    </Button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px]">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="px-5 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide text-left">Page</th>
                      <th className={`${thCls} w-20`}>View</th>
                      <th className={`${thCls} w-20`}>Create</th>
                      <th className={`${thCls} w-28`}>
                        Edit
                        <span className="block text-[10px] font-semibold normal-case tracking-normal">own new: {savedGrace}</span>
                      </th>
                      <th className={`${thCls} w-20`}>Delete</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {PAGES.map((p) => (
                      <tr key={p.key}>
                        <td className="px-5 py-2.5">
                          <p className="text-sm font-bold text-navy">{p.label}</p>
                          <p className="text-xs text-navy/50">{p.help}</p>
                        </td>
                        {ACTIONS.map((a) => {
                          const applies = (p.actions as readonly Action[]).includes(a)
                          const key = perm(p.key, a)
                          return (
                            <td key={a} className="px-2 py-2.5 text-center">
                              {applies ? (
                                <input
                                  type="checkbox"
                                  aria-label={`${p.label}: ${ACTION_LABELS[a]}`}
                                  checked={current.has(key)}
                                  disabled={!perms.edit || locked.has(key)}
                                  onChange={() => toggle(p.key, a)}
                                  className="w-5 h-5 accent-purple cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                                />
                              ) : (
                                <span aria-label="Not applicable" className="text-navy/30">—</span>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-5 py-4 border-t border-gray-100 text-xs text-navy/50 space-y-1">
                <p>Turning off <strong className="text-navy">View</strong> hides the page and turns off Create, Edit and Delete for it.</p>
                <p>Without <strong className="text-navy">Edit</strong>, people can still correct entries they created themselves during the grace period. After that, the entry is read-only for them.</p>
                <p>The Admin role always keeps Users and Roles &amp; Permissions, so nobody can lock everyone out. Audit Log entries can never be edited or deleted.</p>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
