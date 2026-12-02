ALTER TABLE member_contribution_checkouts ADD COLUMN card_capture_verified INTEGER NOT NULL DEFAULT 0 CHECK(card_capture_verified IN (0,1));
ALTER TABLE member_contribution_checkouts ADD COLUMN captured_at TEXT;
ALTER TABLE member_contribution_checkouts ADD COLUMN capture_verified_at TEXT;
