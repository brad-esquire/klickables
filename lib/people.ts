// Admin users double as the sales reps and cash holders on orders. Orders store a
// user's `handle` (e.g. 'kirra'), which is derived from their name when the account
// is created — so existing orders, cash holders and commission payments link up
// as soon as the matching account exists.
//
// Until then, the reps and cash holders the shop used before accounts existed
// (LEGACY_*) stay available, so nothing disappears from the pickers in between.

import 'server-only'
import { cache } from 'react'
import { createAdminClient } from './supabase'

export interface Person { handle: string; name: string; active: boolean }
export interface PersonOption { value: string; label: string }

const LEGACY_REPS: PersonOption[] = [
  { value: 'kirra', label: 'Kirra' },
  { value: 'lorelei', label: 'Lorelei' },
  { value: 'isla', label: 'Isla' },
  { value: 'ashley', label: 'Ashley' },
]

export const WEBSITE: PersonOption = { value: 'website', label: 'Website' }

export const getPeople = cache(async (): Promise<Person[]> => {
  const db = createAdminClient()
  const { data } = await db.from('admin_users').select('handle, name, active').order('name')
  return ((data ?? []) as Person[]).map((p) => ({ ...p, active: !!p.active }))
})

export function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}

// Display name for a handle stored on an order or payment.
export function personLabel(people: Person[], handle: string | null | undefined): string {
  if (!handle) return ''
  if (handle === WEBSITE.value) return WEBSITE.label
  return people.find((p) => p.handle === handle)?.name ?? LEGACY_REPS.find((r) => r.value === handle)?.label ?? capitalize(handle)
}

export function labelMap(people: Person[]): Record<string, string> {
  const map: Record<string, string> = { [WEBSITE.value]: WEBSITE.label }
  for (const r of LEGACY_REPS) map[r.value] = r.label
  for (const p of people) map[p.handle] = p.name
  return map
}

// People who can be picked: active users, plus legacy reps with no account yet.
// `keep` adds values already on the record being edited, so editing an order
// credited to someone since deactivated doesn't silently drop them.
export function pickablePeople(people: Person[], keep: (string | null | undefined)[] = []): PersonOption[] {
  const known = new Set(people.map((p) => p.handle))
  const opts: PersonOption[] = [
    ...people.filter((p) => p.active).map((p) => ({ value: p.handle, label: p.name })),
    ...LEGACY_REPS.filter((r) => !known.has(r.value)),
  ]
  for (const k of keep) {
    if (k && k !== WEBSITE.value && !opts.some((o) => o.value === k)) opts.push({ value: k, label: personLabel(people, k) })
  }
  return opts.sort((a, b) => a.label.localeCompare(b.label))
}

export async function repOptions(keep: (string | null | undefined)[] = []): Promise<PersonOption[]> {
  return [...pickablePeople(await getPeople(), keep), WEBSITE]
}

export async function cashHolderOptions(keep: (string | null | undefined)[] = []): Promise<PersonOption[]> {
  return pickablePeople(await getPeople(), keep)
}

// For API validation: any handle that is (or was) a person, or a legacy rep.
export async function isKnownPerson(handle: string, allowWebsite: boolean): Promise<boolean> {
  if (handle === WEBSITE.value) return allowWebsite
  if (LEGACY_REPS.some((r) => r.value === handle)) return true
  return (await getPeople()).some((p) => p.handle === handle)
}

// A unique handle for a new account, from their name.
export async function makeHandle(name: string): Promise<string> {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'user'
  const db = createAdminClient()
  const { data } = await db.from('admin_users').select('handle')
  const taken = new Set([WEBSITE.value, ...((data ?? []) as { handle: string }[]).map((r) => r.handle)])
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`
}
