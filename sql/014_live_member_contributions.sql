ALTER TABLE member_contribution_checkouts ADD COLUMN environment TEXT NOT NULL DEFAULT 'shopify_test' CHECK(environment IN ('shopify_test','shopify_live'));
ALTER TABLE member_contribution_checkouts ADD COLUMN policy_version TEXT;
