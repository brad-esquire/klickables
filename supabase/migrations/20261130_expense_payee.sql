-- Commission payments are logged as expenses (category 'Commission Payment');
-- payee records which sales rep was paid so the Commissions page can tally it.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payee TEXT;
CREATE INDEX IF NOT EXISTS expenses_payee_idx ON expenses (payee) WHERE payee IS NOT NULL;
