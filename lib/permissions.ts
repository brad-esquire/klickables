// The permission catalogue: one entry per admin page, each with the actions that
// make sense for it. This is the single source of truth — lib/rbac.ts syncs it
// into the `permissions` table and seeds the two system roles from it.
// Safe to import from client components (no server code).

export const ACTIONS = ['view', 'create', 'edit', 'delete'] as const
export type Action = (typeof ACTIONS)[number]

export const ACTION_LABELS: Record<Action, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
}

export interface PageDef {
  key: string
  label: string
  help: string
  actions: readonly Action[]
}

export const PAGES = [
  { key: 'dashboard',       label: 'Dashboard',                help: 'Sales totals and charts',                          actions: ['view'] },
  { key: 'orders',          label: 'Orders',                   help: 'Includes refunds, shipping, payments and postage', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'production',      label: 'Production',               help: 'Production queue',                                 actions: ['view', 'edit'] },
  { key: 'products',        label: 'Products',                 help: 'Products, variants, stock and images',             actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'expenses',        label: 'Expenses',                 help: 'Manual expenses',                                  actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'money',           label: 'Money',                    help: 'Accounts and ledger',                              actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'commissions',     label: 'Commissions: own figures', help: 'Their own sales, earned, paid and owed',           actions: ['view'] },
  { key: 'commissions_all', label: 'Commissions: all reps',    help: 'Everyone’s figures, and paying commission',        actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'accounting',      label: 'Accounting',               help: 'P&L preview and CSV downloads',                    actions: ['view'] },
  { key: 'discounts',       label: 'Discounts',                help: 'Discount codes',                                   actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'settings',        label: 'Settings',                 help: 'Shipping, pickup locations, commission rate',      actions: ['view', 'edit'] },
  { key: 'users',           label: 'Users',                    help: 'Accounts, roles assigned, password resets',        actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'roles',           label: 'Roles & Permissions',      help: 'This page, including the grace period',            actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'audit',           label: 'Audit Log',                help: 'Who changed what, when and from where',            actions: ['view'] },
] as const satisfies readonly PageDef[]

export type PageKey = (typeof PAGES)[number]['key']
export type PermissionKey = `${PageKey}.${Action}`

export function perm(page: PageKey, action: Action): PermissionKey {
  return `${page}.${action}`
}

export const ALL_PERMISSIONS: PermissionKey[] = PAGES.flatMap((p) => p.actions.map((a) => perm(p.key, a)))

export function isPermissionKey(k: string): k is PermissionKey {
  return (ALL_PERMISSIONS as string[]).includes(k)
}

// Pages only the Admin role gets by default.
export const ADMIN_ONLY_PAGES: PageKey[] = ['commissions_all', 'users', 'roles', 'audit']

// The Admin role can never lose these, so nobody can lock everyone out.
export const LOCKED_ADMIN_PERMISSIONS: PermissionKey[] = [
  'users.view', 'users.create', 'users.edit', 'users.delete',
  'roles.view', 'roles.create', 'roles.edit', 'roles.delete',
]

export const SYSTEM_ROLES = [
  { key: 'admin', name: 'Admin', description: 'Full access, including users, roles, the audit log and paying commission.', sort_order: 0 },
  { key: 'user',  name: 'User',  description: 'Everything except access control and paying commission. Sees only their own commission.', sort_order: 1 },
] as const

export function defaultPermissions(roleKey: string): PermissionKey[] {
  if (roleKey === 'admin') return [...ALL_PERMISSIONS]
  return PAGES.filter((p) => !(ADMIN_ONLY_PAGES as string[]).includes(p.key)).flatMap((p) => p.actions.map((a) => perm(p.key, a)))
}

// A permission set is consistent when any create/edit/delete also has view.
export function normalizePermissions(keys: Iterable<string>): PermissionKey[] {
  const set = new Set([...keys].filter(isPermissionKey))
  for (const k of [...set]) {
    const [page, action] = k.split('.') as [PageKey, Action]
    if (action !== 'view') set.add(perm(page, 'view'))
  }
  return ALL_PERMISSIONS.filter((k) => set.has(k))
}

export const DEFAULT_GRACE_MINUTES = 60
