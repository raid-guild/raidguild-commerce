-- Existing cost rows were entered before checkout-mode evidence existed. They are
-- deliberately ineligible for the new discounted physical checkout path.
ALTER TABLE verified_variant_costs ADD COLUMN product_id TEXT;
ALTER TABLE verified_variant_costs ADD COLUMN checkout_mode TEXT CHECK(checkout_mode IN ('shopify_test','live'));
ALTER TABLE verified_variant_costs ADD COLUMN evidence_ref TEXT;
ALTER TABLE verified_variant_costs ADD COLUMN shipping_evidence_ref TEXT;
ALTER TABLE verified_variant_costs ADD COLUMN verified_by TEXT;
ALTER TABLE verified_variant_costs ADD COLUMN verification_hash TEXT;
