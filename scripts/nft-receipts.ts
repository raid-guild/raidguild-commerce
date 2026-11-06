import {db} from '../src/lib/db';
import {collectibleReadiness} from '../src/lib/collectible-config';
import {collectibleTick} from '../src/lib/collectible-worker';
const action=process.argv[2]||'inspect';
if(action==='inspect'){
 console.log(JSON.stringify({readiness:collectibleReadiness(),receipts:db().query('SELECT public_id,status,error_code,updated_at FROM collectible_receipts ORDER BY updated_at DESC LIMIT 100').rows,transactions:db().query('SELECT tx_hash,chain_id,nonce,status,gas_used,effective_gas_price,fee_wei FROM collectible_transactions ORDER BY updated_at DESC LIMIT 100').rows},null,2));
}else if(action==='retry-unsigned'){
 const publicId=process.argv[3],reason=process.argv[4];
 if(!reason||reason.length<8)throw new Error('Provide an operator reason of at least eight characters.');
 const row=db().query("SELECT r.id FROM collectible_receipts r WHERE r.public_id=?1 AND r.status='needs_review' AND NOT EXISTS(SELECT 1 FROM collectible_transactions t WHERE t.receipt_id=r.id)",[publicId]).rows[0];
 if(!row)throw new Error('Only a reviewed receipt with no signed transaction can be requeued.');
 db().query("UPDATE collectible_receipts SET status='queued',next_attempt_at=NULL,error_code=NULL WHERE id=?1",[row.id]);
 const {id}=await import('../src/lib/security');db().query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),'operator:cli','collectible.retry_unsigned',row.id,{reason}]);
}else if(action==='once')await collectibleTick();
else if(action==='reconcile'){
 const publicId=process.argv[3];
 const row=db().query('SELECT r.id,t.id transaction_id,t.status FROM collectible_receipts r JOIN collectible_transactions t ON t.receipt_id=r.id WHERE r.public_id=?1',[publicId]).rows[0];
 if(!row||row.status==='reverted')throw new Error('Existing non-reverted signed transaction required; no new transaction will be created.');
 // Read-only reconciliation/rebroadcast uses original signed bytes, never a new nonce or receipt.
 db().query("UPDATE collectible_transactions SET status='broadcast' WHERE id=?1 AND status='needs_review'",[row.transaction_id]);
 db().query("UPDATE collectible_receipts SET status='broadcast',next_attempt_at=NULL WHERE id=?1",[row.id]);
 await collectibleTick();
}else throw new Error('Usage: nft-receipts inspect|once|reconcile PUBLIC_RECEIPT_ID');
db().end();
