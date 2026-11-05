-- Physical attempts have no digital asset. The sentinel preserves the existing NOT NULL
-- column and all foreign keys without rebuilding the populated checkout table.
ALTER TABLE checkout_attempts ADD COLUMN product_kind TEXT NOT NULL DEFAULT 'digital' CHECK(product_kind IN ('digital','physical'));
ALTER TABLE checkout_attempts ADD COLUMN checkout_mode TEXT NOT NULL DEFAULT 'unknown' CHECK(checkout_mode IN ('unknown','shopify_test','live'));
ALTER TABLE checkout_attempts ADD COLUMN product_snapshot TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(product_snapshot));
ALTER TABLE checkout_attempts ADD COLUMN shipping_minor INTEGER NOT NULL DEFAULT 0 CHECK(shipping_minor>=0);
ALTER TABLE checkout_attempts ADD COLUMN tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor>=0);
ALTER TABLE checkout_attempts ADD COLUMN refunded_shipping_minor INTEGER NOT NULL DEFAULT 0 CHECK(refunded_shipping_minor>=0);
