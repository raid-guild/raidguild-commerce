ALTER TABLE sessions ADD COLUMN portal_authenticated_until TEXT;
ALTER TABLE sessions ADD COLUMN portal_member_until TEXT;

CREATE TABLE verified_variant_costs (
 variant_id TEXT PRIMARY KEY,
 currency TEXT NOT NULL CHECK(currency='USD'),
 production_minor INTEGER NOT NULL CHECK(production_minor>=0),
 handling_minor INTEGER NOT NULL DEFAULT 0 CHECK(handling_minor>=0),
 payment_fee_bps INTEGER NOT NULL CHECK(payment_fee_bps>=0 AND payment_fee_bps<10000),
 payment_fee_fixed_minor INTEGER NOT NULL CHECK(payment_fee_fixed_minor>=0),
 buyer_shipping_verified INTEGER NOT NULL DEFAULT 0 CHECK(buyer_shipping_verified IN (0,1)),
 source TEXT NOT NULL,
 verified_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE price_quotes (
 id TEXT PRIMARY KEY,
 actor_key TEXT NOT NULL,
 user_id TEXT REFERENCES users(id),
 product_id TEXT NOT NULL,
 variant_id TEXT,
 currency TEXT NOT NULL CHECK(currency='USD'),
 base_minor INTEGER NOT NULL,
 requested_minor INTEGER,
 discount_bps INTEGER NOT NULL,
 floor_minor INTEGER,
 final_minor INTEGER,
 status TEXT NOT NULL,
 reason TEXT,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at TEXT NOT NULL
);

CREATE TABLE digital_grants (
 id TEXT PRIMARY KEY,
 quote_id TEXT NOT NULL UNIQUE REFERENCES price_quotes(id),
 user_id TEXT NOT NULL REFERENCES users(id),
 product_id TEXT NOT NULL,
 asset_sha256 TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'active',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(user_id,product_id,asset_sha256)
);
