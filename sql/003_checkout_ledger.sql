CREATE TABLE checkout_attempts (
 id TEXT PRIMARY KEY,
 quote_id TEXT NOT NULL UNIQUE REFERENCES price_quotes(id),
 actor_key TEXT NOT NULL,
 user_id TEXT REFERENCES users(id),
 email TEXT NOT NULL,
 product_id TEXT NOT NULL,
 asset_sha256 TEXT NOT NULL,
 variant_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 currency TEXT NOT NULL CHECK(currency='USD'),
 status TEXT NOT NULL DEFAULT 'creating' CHECK(status IN ('creating','pending','paid','refunded','failed','needs_review')),
 shopify_draft_id TEXT UNIQUE,
 shopify_order_id TEXT UNIQUE,
 invoice_url TEXT,
 error_code TEXT,
 refunded_minor INTEGER NOT NULL DEFAULT 0,
 refunded_tax_minor INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX checkout_attempts_email_idx ON checkout_attempts(email);
CREATE TABLE shopify_webhook_inbox (
 delivery_id TEXT PRIMARY KEY,
 event_id TEXT,
 topic TEXT NOT NULL,
 shop_domain TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','processed','ignored','needs_review')),
 error_code TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 claimed_at TEXT,
 received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 processed_at TEXT
);
CREATE TABLE commerce_financial_events (
 id TEXT PRIMARY KEY,
 source_key TEXT NOT NULL UNIQUE,
 checkout_id TEXT REFERENCES checkout_attempts(id),
 kind TEXT NOT NULL,
 amount_minor INTEGER NOT NULL,
 currency TEXT NOT NULL CHECK(currency='USD'),
 source TEXT NOT NULL,
 evidence TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(evidence)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX commerce_financial_events_checkout_idx ON commerce_financial_events(checkout_id);
CREATE TABLE paid_digital_grants (
 id TEXT PRIMARY KEY,
 checkout_id TEXT NOT NULL UNIQUE REFERENCES checkout_attempts(id),
 user_id TEXT REFERENCES users(id),
 product_id TEXT NOT NULL,
 asset_sha256 TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE purchase_access (
 token_hash TEXT PRIMARY KEY,
 checkout_id TEXT NOT NULL REFERENCES checkout_attempts(id),
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE purchase_claims (
 token_hash TEXT PRIMARY KEY,
 checkout_id TEXT NOT NULL REFERENCES checkout_attempts(id),
 expires_at TEXT NOT NULL,
 consumed_at TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE commerce_costs (
 id TEXT PRIMARY KEY,
 source_key TEXT NOT NULL UNIQUE,
 checkout_id TEXT REFERENCES checkout_attempts(id),
 category TEXT NOT NULL CHECK(category IN ('production','shipping','payment_fee','platform','refund_fee','other')),
 amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),
 currency TEXT NOT NULL CHECK(currency='USD'),
 evidence_ref TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','verified','rejected')),
 entered_by TEXT NOT NULL,
 verified_by TEXT,
 effective_on TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 verified_at TEXT
);
CREATE TABLE settlement_policies (
 id TEXT PRIMARY KEY,
 effective_from TEXT NOT NULL UNIQUE,
 fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 0 AND 10000),
 minimum_fee_minor INTEGER NOT NULL CHECK(minimum_fee_minor>=0),
 fee_mode TEXT NOT NULL CHECK(fee_mode IN ('additive','floor')),
 reserve_bps INTEGER NOT NULL CHECK(reserve_bps BETWEEN 0 AND 10000),
 approved_by TEXT NOT NULL,
 evidence_ref TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE settlement_statements (
 id TEXT PRIMARY KEY,
 period_start TEXT NOT NULL,
 period_end TEXT NOT NULL,
 policy_id TEXT NOT NULL REFERENCES settlement_policies(id),
 version INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','paid','void')),
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 prepared_by TEXT NOT NULL,
 approved_by TEXT,
 approved_at TEXT,
 payment_ref TEXT,
 paid_at TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(period_start,period_end,version)
);
CREATE TABLE creator_allocations (
 id TEXT PRIMARY KEY,
 settlement_id TEXT NOT NULL REFERENCES settlement_statements(id),
 creator_ref TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),
 status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','paid','void')),
 evidence_ref TEXT,
 payment_ref TEXT,
 entered_by TEXT NOT NULL,
 approved_by TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
