'use client'

import { Fragment, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Download } from 'lucide-react'

const thCls = 'px-3 py-3 text-xs font-bold text-navy/50 uppercase tracking-wide text-left'
const filterLabel = 'flex flex-col gap-1.5 text-xs font-bold text-navy/60'
const filterInput = 'min-h-10 min-w-36 border-2 border-gray-200 rounded-xl px-3 text-sm text-navy bg-white focus:outline-none focus:border-purple'

export interface AuditEntry {
  id: string
  when: string
  user: string
  action: string
  actionLabel: string
  summary: string
  pageLabel: string
  ip: string
  location: string
  device: string
  viaGrace: boolean
  changes: { label: string; before: string; after: string }[]
  values: { label: string; value: string }[]
  hasDetails: boolean
}

interface Option { value: string; label: string }

interface Props {
  entries: AuditEntry[]
  filters: { user: string; page: string; action: string; from: string; to: string }
  userOptions: string[]
  pageOptions: Option[]
  actionOptions: Option[]
  csvHref: string
  olderHref: string | null
  newestHref: string | null
}

const ACTION_STYLES: Record<string, string> = {
  create: 'bg-emerald-50 text-emerald-800',
  update: 'bg-blue-50 text-blue-800',
  delete: 'bg-red-50 text-red-800',
  sign_in: 'bg-gray-100 text-gray-700',
  sign_in_failed: 'bg-orange-50 text-orange-800',
  sign_in_blocked: 'bg-orange-100 text-orange-900',
  password_change: 'bg-purple/10 text-purple',
}

export default function AuditLogView({
  entries, filters, userOptions, pageOptions, actionOptions, csvHref, olderHref, newestHref,
}: Props) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const filtered = Object.values(filters).some(Boolean)

  return (
    <div className="max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-black text-navy">Audit Log</h1>
          <p className="text-navy/50 text-sm mt-1">
            Every change in the admin: who made it, when, from which IP address, and what changed. Entries can&apos;t be edited or deleted.
          </p>
        </div>
        <a
          href={csvHref}
          className="inline-flex items-center gap-1.5 border-2 border-navy text-navy rounded-full px-4 py-1.5 text-sm font-bold hover:bg-navy hover:text-white transition-all"
        >
          <Download size={14} />Download CSV
        </a>
      </div>

      {/* Filters: a plain GET form, so filtered views can be bookmarked and shared. */}
      <form method="get" action="/admin/audit" className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 mb-5 flex flex-wrap items-end gap-3">
        <label className={filterLabel}>
          User
          <select name="user" defaultValue={filters.user} className={filterInput}>
            <option value="">Everyone</option>
            {userOptions.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </label>
        <label className={filterLabel}>
          Page
          <select name="page" defaultValue={filters.page} className={filterInput}>
            <option value="">All pages</option>
            {pageOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className={filterLabel}>
          Action
          <select name="action" defaultValue={filters.action} className={filterInput}>
            <option value="">All actions</option>
            {actionOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className={filterLabel}>
          From
          <input type="date" name="from" defaultValue={filters.from} className={filterInput} />
        </label>
        <label className={filterLabel}>
          To
          <input type="date" name="to" defaultValue={filters.to} className={filterInput} />
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" className="min-h-10 px-5 rounded-full bg-purple text-white text-sm font-bold hover:bg-purple/85 cursor-pointer">Filter</button>
          {filtered && <Link href="/admin/audit" className="text-sm font-bold text-purple hover:underline">Clear</Link>}
        </div>
      </form>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr className="border-b border-gray-100">
                <th className={`${thCls} pl-5`}>When</th>
                <th className={thCls}>User</th>
                <th className={thCls}>Action</th>
                <th className={thCls}>What</th>
                <th className={thCls}>IP address</th>
                <th className={thCls}>Location</th>
                <th className="px-5 py-3"><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const isOpen = !!open[e.id]
                const panelId = `audit-details-${e.id}`
                return (
                  <Fragment key={e.id}>
                    <tr className="border-t border-gray-50 hover:bg-gray-50/50">
                      <td className="pl-5 pr-3 py-3 text-sm text-navy/60 whitespace-nowrap">{e.when}</td>
                      <td className="px-3 py-3 text-sm font-bold text-navy">{e.user}</td>
                      <td className="px-3 py-3">
                        <span className={`text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${ACTION_STYLES[e.action] ?? 'bg-gray-100 text-gray-700'}`}>{e.actionLabel}</span>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-sm font-semibold text-navy">{e.summary}</p>
                        {(e.pageLabel || e.viaGrace) && (
                          <p className="text-xs text-navy/50">{[e.pageLabel, e.viaGrace ? 'grace period' : ''].filter(Boolean).join(' · ')}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-navy/80">{e.ip || '—'}</td>
                      <td className="px-3 py-3 text-sm text-navy/60">{e.location}</td>
                      <td className="px-5 py-2 text-right">
                        {e.hasDetails && (
                          <button
                            type="button"
                            onClick={() => setOpen((o) => ({ ...o, [e.id]: !isOpen }))}
                            aria-expanded={isOpen}
                            aria-controls={panelId}
                            className="text-xs font-bold text-navy border border-gray-200 rounded-lg px-3 py-2 hover:border-navy/40 cursor-pointer"
                          >
                            {isOpen ? 'Hide' : 'Details'}
                          </button>
                        )}
                      </td>
                    </tr>
                    {e.hasDetails && (
                      <tr id={panelId} hidden={!isOpen}>
                        <td colSpan={7} className="px-5 pb-4">
                          <DetailsPanel entry={e} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        {entries.length === 0 && (
          <p className="px-5 py-6 text-sm text-navy/50">{filtered ? 'No entries match these filters.' : 'Nothing has been logged yet.'}</p>
        )}
        {(olderHref || newestHref) && (
          <div className="flex justify-between gap-4 px-5 py-3 border-t border-gray-100 text-sm font-bold">
            {newestHref ? <Link href={newestHref} className="text-purple hover:underline">Back to newest</Link> : <span />}
            {olderHref && <Link href={olderHref} className="text-purple hover:underline">Older entries</Link>}
          </div>
        )}
        <p className="px-5 py-3 border-t border-gray-100 text-xs text-navy/50">Location is approximate, worked out from the IP address.</p>
      </div>
    </div>
  )
}

function DetailsPanel({ entry: e }: { entry: AuditEntry }) {
  const rowCls = 'grid grid-cols-[minmax(140px,200px)_minmax(0,1fr)] gap-3 px-3.5 py-2.5 border-t border-gray-100 text-sm items-baseline'
  const isUpdate = e.action === 'update' || (e.changes.length > 0 && e.values.length === 0)
  const isDelete = e.action === 'delete'
  const heading = isUpdate ? 'Changed' : isDelete ? 'Deleted. These were the details at the time' : 'Added with these details'

  return (
    <div className="bg-gray-50 border border-gray-100 rounded-xl overflow-hidden">
      <p className="px-3.5 pt-2.5 pb-1 text-xs font-black text-navy/60">{heading}</p>
      {isUpdate
        ? e.changes.map((c, i) => (
            <div key={i} className={rowCls}>
              <span className="font-bold text-navy">{c.label}</span>
              <span className="flex flex-wrap items-baseline gap-2 break-words">
                <span className="text-gray-500 line-through">{c.before}</span>
                <ArrowRight size={14} strokeWidth={2.4} className="text-gray-500 self-center shrink-0" role="img" aria-label="changed to" />
                <span className="text-emerald-800 font-black">{c.after}</span>
              </span>
            </div>
          ))
        : e.values.map((v, i) => (
            <div key={i} className={rowCls}>
              <span className="font-bold text-navy">{v.label}</span>
              <span className={`break-words ${isDelete ? 'text-red-800' : 'text-navy'}`}>{v.value}</span>
            </div>
          ))}
      <p className="px-3.5 py-2.5 border-t border-gray-100 text-xs text-navy/60">
        {e.device}
        {e.viaGrace && <span className="block mt-0.5">Allowed by the grace period (their own entry)</span>}
      </p>
    </div>
  )
}
