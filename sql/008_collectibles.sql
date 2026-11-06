CREATE TABLE collectible_receipts (
 id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL UNIQUE REFERENCES checkout_attempts(id),
 public_id TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 disclaimer_version TEXT NOT NULL, opted_in_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK(status IN ('awaiting_payment','queued','preparing','signed','broadcast','confirmed','needs_review','cancelled')),
 chain_id INTEGER, contract_address TEXT, metadata TEXT, token_uri TEXT, artwork_path TEXT,
 artwork_sha256 TEXT, error_code TEXT, next_attempt_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE collectible_transactions (
 id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL UNIQUE REFERENCES collectible_receipts(id),
 chain_id INTEGER NOT NULL, signer TEXT NOT NULL, nonce INTEGER NOT NULL, tx_hash TEXT NOT NULL UNIQUE,
 raw_transaction TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('signed','broadcast','confirmed','reverted','needs_review')),
 block_number TEXT, block_hash TEXT, gas_used TEXT, effective_gas_price TEXT, fee_wei TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(chain_id,signer,nonce)
);
CREATE TABLE collectible_worker_lock (id INTEGER PRIMARY KEY CHECK(id=1), holder TEXT, expires_at TEXT);
INSERT INTO collectible_worker_lock(id) VALUES(1);
CREATE INDEX collectible_pending ON collectible_receipts(status,next_attempt_at);
