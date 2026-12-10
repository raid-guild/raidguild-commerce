CREATE TABLE cookiejar_supporter_purchases (
  checkout_id TEXT PRIMARY KEY REFERENCES checkout_attempts(id),
  environment TEXT NOT NULL CHECK(environment IN ('test','live')),
  paid_minor INTEGER NOT NULL CHECK(paid_minor>0),
  refunded_product_minor INTEGER NOT NULL DEFAULT 0 CHECK(refunded_product_minor>=0),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','refunded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(refunded_product_minor<=paid_minor)
);
CREATE INDEX cookiejar_supporter_purchases_environment_idx ON cookiejar_supporter_purchases(environment,status);

-- A short lease prevents concurrent webhook/worker requests from sending the same receipt.
ALTER TABLE outbox ADD COLUMN claimed_at TEXT;
ALTER TABLE outbox ADD COLUMN claim_token TEXT;
