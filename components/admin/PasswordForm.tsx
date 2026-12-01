'use client'

import { useState } from 'react'
import Button from '@/components/ui/Button'

const inputCls = 'w-full border-2 border-gray-200 rounded-xl px-4 py-2.5 focus:outline-none focus:border-purple transition-colors'
const labelCls = 'block text-sm font-bold text-navy mb-1'

// Used by the first-sign-in Welcome page (temporary password: no current password
// needed, then on to the dashboard) and by My account.
export default function PasswordForm({ temporary }: { temporary: boolean }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setDone(false)
    if (!temporary && !current) { setError('Enter your current password.'); return }
    if (next.length < 10) { setError('Use at least 10 characters.'); return }
    if (next !== confirm) { setError('The two new passwords don’t match.'); return }
    setSaving(true)
    const res = await fetch('/api/admin/account/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: temporary ? undefined : current, newPassword: next }),
    })
    if (!res.ok) {
      setSaving(false)
      const body = await res.json().catch(() => null)
      setError((body as { error?: string } | null)?.error ?? 'Failed to save your password. Please try again.')
      return
    }
    if (temporary) {
      // A full load, so the dashboard layout sees the cleared flag.
      window.location.assign('/admin')
      return
    }
    setSaving(false)
    setCurrent('')
    setNext('')
    setConfirm('')
    setDone(true)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {!temporary && (
        <div>
          <label htmlFor="current-password" className={labelCls}>Current password</label>
          <input id="current-password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputCls} />
        </div>
      )}
      <div>
        <label htmlFor="new-password" className={labelCls}>New password</label>
        <input id="new-password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputCls} autoFocus={temporary} />
      </div>
      <div>
        <label htmlFor="confirm-password" className={labelCls}>Confirm new password</label>
        <input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls} />
      </div>
      <p className="text-sm text-navy/50">
        At least 10 characters. {temporary ? 'It can’t be the temporary password.' : 'It must be different from your current one.'}
      </p>
      {error && <p role="alert" className="text-red-500 text-sm">{error}</p>}
      {done && <p role="status" className="text-emerald-700 text-sm font-semibold">Password changed. Use it next time you sign in.</p>}
      <Button type="submit" size={temporary ? 'lg' : 'md'} disabled={saving} className={temporary ? 'w-full' : ''}>
        {saving ? 'Saving…' : temporary ? 'Save and continue' : 'Change password'}
      </Button>
    </form>
  )
}
