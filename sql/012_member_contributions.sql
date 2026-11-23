CREATE TABLE member_contribution_checkouts (
  id TEXT PRIMARY KEY,
  authorization_id TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  portal_issuer TEXT NOT NULL,
  portal_user_id TEXT NOT NULL,
  plan_key TEXT NOT NULL,
  period_key TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 2000 AND 20000 AND amount_minor % 2000 = 0),
  email TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  shopify_draft_id TEXT UNIQUE,
  shopify_order_id TEXT UNIQUE,
  invoice_url TEXT,
  status TEXT NOT NULL DEFAULT 'creating' CHECK(status IN ('creating','pending','captured','refunded','disputed','needs_review')),
  refunded_subtotal_minor INTEGER NOT NULL DEFAULT 0,
  refunded_tax_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX member_contribution_checkouts_status_idx ON member_contribution_checkouts(status,next_attempt_at);
CREATE TABLE member_contribution_events (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  checkout_id TEXT NOT NULL REFERENCES member_contribution_checkouts(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE member_contribution_outbox (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  checkout_id TEXT NOT NULL REFERENCES member_contribution_checkouts(id) ON DELETE RESTRICT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','delivered','needs_review')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_at TEXT,
  delivered_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
