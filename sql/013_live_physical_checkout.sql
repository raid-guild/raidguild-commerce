-- Keep verified cost evidence independent for test and live payments. Historic
-- unscoped evidence remains quarantined as legacy rather than being promoted.
CREATE TABLE verified_variant_costs_new (
 variant_id TEXT NOT NULL, currency TEXT NOT NULL CHECK(currency='USD'),
 production_minor INTEGER NOT NULL CHECK(production_minor>=0),
 handling_minor INTEGER NOT NULL CHECK(handling_minor>=0),
 payment_fee_bps INTEGER NOT NULL CHECK(payment_fee_bps>=0 AND payment_fee_bps<10000),
 payment_fee_fixed_minor INTEGER NOT NULL CHECK(payment_fee_fixed_minor>=0),
 buyer_shipping_verified INTEGER NOT NULL CHECK(buyer_shipping_verified IN (0,1)),
 source TEXT NOT NULL, verified_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, product_id TEXT, checkout_mode TEXT NOT NULL DEFAULT 'legacy'
 CHECK(checkout_mode IN ('legacy','shopify_test','live')),
 evidence_ref TEXT, shipping_evidence_ref TEXT, verified_by TEXT,
 verification_hash TEXT, shipping_tax_fee_allowance_minor INTEGER NOT NULL DEFAULT 0
 CHECK(shipping_tax_fee_allowance_minor>=0), coverage_notes TEXT,
 PRIMARY KEY(variant_id,checkout_mode)
);
INSERT INTO verified_variant_costs_new(variant_id,currency,production_minor,handling_minor,payment_fee_bps,payment_fee_fixed_minor,buyer_shipping_verified,source,verified_at,expires_at,updated_at,product_id,checkout_mode,evidence_ref,shipping_evidence_ref,verified_by,verification_hash)
 SELECT variant_id,currency,production_minor,handling_minor,payment_fee_bps,payment_fee_fixed_minor,buyer_shipping_verified,source,verified_at,expires_at,updated_at,product_id,COALESCE(checkout_mode,'legacy'),evidence_ref,shipping_evidence_ref,verified_by,verification_hash FROM verified_variant_costs;
DROP TABLE verified_variant_costs;
ALTER TABLE verified_variant_costs_new RENAME TO verified_variant_costs;

ALTER TABLE checkout_attempts ADD COLUMN fulfillment_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE checkout_attempts ADD COLUMN supplier_status TEXT NOT NULL DEFAULT 'unsubmitted';
ALTER TABLE checkout_attempts ADD COLUMN supplier_reference TEXT;
ALTER TABLE checkout_attempts ADD COLUMN tracking_reference TEXT;
ALTER TABLE checkout_attempts ADD COLUMN shopify_cancelled_at TEXT;
CREATE TABLE physical_order_events (
 id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL REFERENCES checkout_attempts(id),
 event_kind TEXT NOT NULL CHECK(event_kind IN ('supplier_ordered','supplier_failed','supplier_cancelled','supplier_shipped','supplier_delivered','note')),
 reference TEXT NOT NULL, detail TEXT, actor_key TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE physical_refund_movements (
 checkout_id TEXT NOT NULL REFERENCES checkout_attempts(id), refund_id TEXT NOT NULL,
 product_minor INTEGER NOT NULL CHECK(product_minor>=0),
 shipping_minor INTEGER NOT NULL CHECK(shipping_minor>=0),
 tax_minor INTEGER NOT NULL CHECK(tax_minor>=0),
 total_minor INTEGER NOT NULL CHECK(total_minor>=0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(checkout_id,refund_id)
);
ALTER TABLE commerce_costs ADD COLUMN checkout_mode TEXT NOT NULL DEFAULT 'unknown'
 CHECK(checkout_mode IN ('unknown','shopify_test','live'));
UPDATE commerce_costs SET checkout_mode=(SELECT checkout_mode FROM checkout_attempts WHERE id=commerce_costs.checkout_id)
 WHERE checkout_id IS NOT NULL AND EXISTS(SELECT 1 FROM checkout_attempts WHERE id=commerce_costs.checkout_id AND checkout_mode IN ('shopify_test','live'));
-- A supplier reimbursement is immutable evidence linked to its original
-- expense. It is approved separately and never rewrites the source invoice.
CREATE TABLE commerce_cost_credits (
 id TEXT PRIMARY KEY, source_key TEXT NOT NULL UNIQUE,
 original_cost_id TEXT NOT NULL REFERENCES commerce_costs(id),
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 currency TEXT NOT NULL CHECK(currency='USD'), evidence_ref TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','verified','rejected')),
 checkout_mode TEXT NOT NULL CHECK(checkout_mode IN ('shopify_test','live')),
 entered_by TEXT NOT NULL, verified_by TEXT, effective_on TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, verified_at TEXT
);
CREATE INDEX commerce_cost_credits_original_idx ON commerce_cost_credits(original_cost_id);
CREATE TRIGGER commerce_cost_source_unique_insert BEFORE INSERT ON commerce_costs
 WHEN EXISTS(SELECT 1 FROM commerce_cost_credits WHERE source_key=NEW.source_key)
 BEGIN SELECT RAISE(ABORT,'COST_SOURCE_EXISTS'); END;
CREATE TRIGGER commerce_cost_source_unique_update BEFORE UPDATE OF source_key ON commerce_costs
 WHEN EXISTS(SELECT 1 FROM commerce_cost_credits WHERE source_key=NEW.source_key)
 BEGIN SELECT RAISE(ABORT,'COST_SOURCE_EXISTS'); END;
CREATE TRIGGER commerce_credit_source_unique_insert BEFORE INSERT ON commerce_cost_credits
 WHEN EXISTS(SELECT 1 FROM commerce_costs WHERE source_key=NEW.source_key)
 BEGIN SELECT RAISE(ABORT,'COST_SOURCE_EXISTS'); END;
CREATE TRIGGER commerce_credit_source_unique_update BEFORE UPDATE OF source_key ON commerce_cost_credits
 WHEN EXISTS(SELECT 1 FROM commerce_costs WHERE source_key=NEW.source_key)
 BEGIN SELECT RAISE(ABORT,'COST_SOURCE_EXISTS'); END;
