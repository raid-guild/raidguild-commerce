CREATE TRIGGER collectible_issuance_immutable
BEFORE UPDATE OF public_id,recipient,disclaimer_version,chain_id,contract_address,metadata,token_uri,artwork_path,artwork_sha256 ON collectible_receipts
WHEN EXISTS(SELECT 1 FROM collectible_transactions t WHERE t.receipt_id=OLD.id)
 AND (OLD.public_id IS NOT NEW.public_id OR OLD.recipient IS NOT NEW.recipient
 OR OLD.disclaimer_version IS NOT NEW.disclaimer_version OR OLD.chain_id IS NOT NEW.chain_id
 OR OLD.contract_address IS NOT NEW.contract_address OR OLD.metadata IS NOT NEW.metadata
 OR OLD.token_uri IS NOT NEW.token_uri OR OLD.artwork_path IS NOT NEW.artwork_path
 OR OLD.artwork_sha256 IS NOT NEW.artwork_sha256)
BEGIN SELECT RAISE(ABORT,'COLLECTIBLE_ISSUANCE_IMMUTABLE'); END;

CREATE TRIGGER collectible_signed_bytes_immutable
BEFORE UPDATE OF receipt_id,chain_id,signer,nonce,tx_hash,raw_transaction ON collectible_transactions
WHEN OLD.receipt_id IS NOT NEW.receipt_id OR OLD.chain_id IS NOT NEW.chain_id
 OR OLD.signer IS NOT NEW.signer OR OLD.nonce IS NOT NEW.nonce
 OR OLD.tx_hash IS NOT NEW.tx_hash OR OLD.raw_transaction IS NOT NEW.raw_transaction
BEGIN SELECT RAISE(ABORT,'COLLECTIBLE_SIGNED_BYTES_IMMUTABLE'); END;

CREATE TRIGGER collectible_transactions_no_delete BEFORE DELETE ON collectible_transactions
BEGIN SELECT RAISE(ABORT,'COLLECTIBLE_TRANSACTION_HISTORY_IMMUTABLE'); END;
