-- Individual admin logins, roles and permissions, and an audit trail.
--
-- The permission catalogue and the two system roles (Admin, User) are defined in
-- lib/permissions.ts and synced into these tables by the app (lib/rbac.ts), so the
-- code and the database can't drift apart. Users are created from the admin's
-- Users page; the first sign-in with the old shared ADMIN_EMAIL login creates the
-- first Admin account.

CREATE TABLE IF NOT EXISTS roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key         TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT,
  is_system   BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS permissions (
  key        TEXT PRIMARY KEY,          -- e.g. 'orders.edit'
  page       TEXT NOT NULL,
  action     TEXT NOT NULL CHECK (action IN ('view', 'create', 'edit', 'delete')),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id        UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE IF NOT EXISTS admin_users (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 TEXT NOT NULL,
  email                TEXT NOT NULL UNIQUE,   -- stored lower-case
  -- Internal key used on orders (sales_reps, cash_holder) and commission payments
  -- (expenses.payee). Derived from the name at creation and never changed, so a
  -- user named "Kirra" picks up the orders already credited to 'kirra'.
  handle               TEXT NOT NULL UNIQUE,
  password_hash        TEXT NOT NULL,
  role_id              UUID NOT NULL REFERENCES roles(id),
  active               BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at        TIMESTAMPTZ,
  created_by           UUID,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id     UUID,                 -- null for failed sign-ins, Website, Stripe
  user_name   TEXT NOT NULL,        -- snapshot, so renames don't rewrite history
  action      TEXT NOT NULL,        -- create | update | delete | sign_in | sign_in_failed | sign_in_blocked | password_change
  page        TEXT,                 -- permission page key, e.g. 'orders'
  entity_type TEXT,                 -- table, e.g. 'orders'
  entity_id   TEXT,
  summary     TEXT NOT NULL,
  -- update: [{field, label, before, after}]; create/delete: [{field, label, value}]
  changes     JSONB,
  via_grace   BOOLEAN NOT NULL DEFAULT FALSE,
  ip          TEXT,
  location    TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_occurred_idx ON audit_log (occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_user_idx ON audit_log (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_signin_idx ON audit_log (action, entity_id, occurred_at DESC);

-- The audit trail is append-only, even for the service role.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- Who created each record, for the edit grace period.
ALTER TABLE orders             ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE products           ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE expenses           ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE discount_codes     ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE money_accounts     ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE money_transactions ADD COLUMN IF NOT EXISTS created_by UUID;
ALTER TABLE payment_events     ADD COLUMN IF NOT EXISTS created_by UUID;

-- Only the server (service role) reads these; the public anon key must never see
-- password hashes or the audit trail.
ALTER TABLE roles            ENABLE ROW LEVEL SECURITY;
ALTER TABLE permissions      ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_users      ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log        ENABLE ROW LEVEL SECURITY;

INSERT INTO settings (key, value) VALUES ('edit_grace_minutes', '60') ON CONFLICT (key) DO NOTHING;
