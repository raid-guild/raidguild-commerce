CREATE TABLE commerce_access_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  product_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  environment TEXT NOT NULL CHECK(environment IN ('test','live')),
  source_kind TEXT NOT NULL CHECK(source_kind IN ('free_claim','paid_checkout')),
  source_ref TEXT NOT NULL,
  checkout_id TEXT REFERENCES checkout_attempts(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  UNIQUE(environment,capability,source_kind,source_ref)
);
CREATE INDEX commerce_access_grants_lookup ON commerce_access_grants(user_id,capability,environment,status);
ALTER TABLE checkout_attempts ADD COLUMN delivery_kind TEXT NOT NULL DEFAULT 'download' CHECK(delivery_kind IN ('download','entitlement'));
ALTER TABLE checkout_attempts ADD COLUMN entitlement_key TEXT;
CREATE TABLE commerce_launch_intents (
  nonce_hash TEXT PRIMARY KEY,
  return_path TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
