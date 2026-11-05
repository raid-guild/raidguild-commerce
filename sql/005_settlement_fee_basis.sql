ALTER TABLE settlement_policies ADD COLUMN fee_basis TEXT NOT NULL DEFAULT 'net_after_costs_v1'
 CHECK(fee_basis IN ('net_after_costs_v1','net_product_sales_v1'));
