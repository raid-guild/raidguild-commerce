import { randomBytes } from 'node:crypto';
import { isAddress, getAddress } from 'viem';
import { db, type Sql } from './db';
import { hash, HttpError, id, type Actor } from './security';
import { collectibleEnabled, collectibleReadiness, COLLECTIBLE_DISCLAIMER, COLLECTIBLE_DISCLAIMER_VERSION } from './collectible-config';

export type PurchaseProof={anonymous?:string;paid?:string};
export function requireCollectibles(){if(!collectibleEnabled())throw new HttpError(404,'NFT_RECEIPTS_DISABLED');}
export function ownedCheckout(a:Actor,checkoutId:string,proof:PurchaseProof={}){
 if(a.kind==='agent')throw new HttpError(404,'NOT_FOUND');
 const row=db().query('SELECT * FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0];
 const own=row&&(a.kind==='user'&&row.user_id===a.userId||row.actor_key===a.key||proof.anonymous&&row.actor_key===`guest:${hash(proof.anonymous)}`||proof.paid&&db().query('SELECT 1 FROM purchase_access WHERE checkout_id=?1 AND token_hash=?2 AND expires_at>CURRENT_TIMESTAMP',[checkoutId,hash(proof.paid)]).rowCount);
 if(!own)throw new HttpError(404,'NOT_FOUND');return row;
}
export function collectibleView(checkoutId:string){
 const row=db().query('SELECT r.*,t.tx_hash,t.fee_wei,t.status transaction_status FROM collectible_receipts r LEFT JOIN collectible_transactions t ON t.receipt_id=r.id WHERE r.checkout_id=?1',[checkoutId]).rows[0];
 if(!row)return {receipt:null,readiness:collectibleReadiness(),disclaimer:COLLECTIBLE_DISCLAIMER};
 return {receipt:{id:row.public_id,recipient:row.recipient,revision:row.revision,status:row.status,chainId:row.chain_id||11155111,transactionHash:row.tx_hash||null,feeWei:row.fee_wei||null,errorCode:row.error_code,publicUrl:row.metadata?`/collectibles/${row.public_id}`:null},readiness:collectibleReadiness(),disclaimer:COLLECTIBLE_DISCLAIMER};
}
export function optInCollectible(sql:Sql,a:Actor,checkoutId:string,input:any,proof:PurchaseProof={}){
 requireCollectibles();const checkout=ownedCheckout(a,checkoutId,proof);
 if(checkout.product_id==='rg:digital:cookiejar-supporter-pass')throw new HttpError(422,'COLLECTIBLE_NOT_AVAILABLE');
 if(!input||input.confirmed!==true||input.disclaimerVersion!==COLLECTIBLE_DISCLAIMER_VERSION||typeof input.recipient!=='string'||!isAddress(input.recipient,{strict:true})||/^0x0{40}$/i.test(input.recipient))throw new HttpError(422,'INVALID_COLLECTIBLE_RECIPIENT_OR_CONSENT');
 if(!['creating','pending','paid'].includes(checkout.status)||checkout.refunded_minor>0)throw new HttpError(409,'COLLECTIBLE_PURCHASE_NOT_ELIGIBLE');
 const recipient=getAddress(input.recipient);
 const prior=sql.query('SELECT * FROM collectible_receipts WHERE checkout_id=?1',[checkoutId]).rows[0];
 if(prior){
  if(sql.query('SELECT 1 FROM collectible_transactions WHERE receipt_id=?1',[prior.id]).rowCount||['preparing','signed','broadcast','confirmed','needs_review'].includes(prior.status))throw new HttpError(409,'COLLECTIBLE_RECIPIENT_LOCKED');
  if(input.expectedRevision!==prior.revision)throw new HttpError(409,'STALE_REVISION');
  sql.query("UPDATE collectible_receipts SET recipient=?2,revision=revision+1,status=?3,disclaimer_version=?4,opted_in_at=CURRENT_TIMESTAMP,error_code=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[prior.id,recipient,checkout.status==='paid'?'queued':'awaiting_payment',COLLECTIBLE_DISCLAIMER_VERSION]);
 }else sql.query('INSERT INTO collectible_receipts(id,checkout_id,public_id,recipient,disclaimer_version,status) VALUES(?1,?2,?3,?4,?5,?6)',[id('nft'),checkoutId,`0x${randomBytes(32).toString('hex')}`,recipient,COLLECTIBLE_DISCLAIMER_VERSION,checkout.status==='paid'?'queued':'awaiting_payment']);
 sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,'collectible.opt_in',checkoutId,{disclaimerVersion:COLLECTIBLE_DISCLAIMER_VERSION}]);
 return collectibleView(checkoutId);
}
export function cancelCollectible(sql:Sql,a:Actor,checkoutId:string,proof:PurchaseProof={}){
 requireCollectibles();ownedCheckout(a,checkoutId,proof);
 const row=sql.query('SELECT * FROM collectible_receipts WHERE checkout_id=?1',[checkoutId]).rows[0];
 if(!row)throw new HttpError(404,'NOT_FOUND');
 if(sql.query('SELECT 1 FROM collectible_transactions WHERE receipt_id=?1',[row.id]).rowCount||!['awaiting_payment','queued','cancelled'].includes(row.status))throw new HttpError(409,'COLLECTIBLE_RECIPIENT_LOCKED');
 sql.query("UPDATE collectible_receipts SET status='cancelled',revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id]);
 return collectibleView(checkoutId);
}
export function queuePaidCollectible(sql:Sql,checkoutId:string){
 sql.query("UPDATE collectible_receipts SET status='queued',updated_at=CURRENT_TIMESTAMP WHERE checkout_id=?1 AND status='awaiting_payment' AND EXISTS(SELECT 1 FROM checkout_attempts c WHERE c.id=?1 AND c.status='paid' AND c.refunded_minor=0)",[checkoutId]);
 sql.query("UPDATE collectible_receipts SET status='cancelled',error_code='PURCHASE_REFUNDED',updated_at=CURRENT_TIMESTAMP WHERE checkout_id=?1 AND status IN ('awaiting_payment','queued') AND EXISTS(SELECT 1 FROM checkout_attempts c WHERE c.id=?1 AND (c.status='refunded' OR c.refunded_minor>0))",[checkoutId]);
}
export function listCollectibles(a:Actor,proof:PurchaseProof={}){
 requireCollectibles();if(a.kind==='agent')throw new HttpError(403,'HUMAN_PURCHASE_OWNER_REQUIRED');
 const rows=db().query('SELECT c.id,c.product_snapshot FROM checkout_attempts c WHERE c.user_id=?1 OR c.actor_key=?2 OR c.actor_key=?3 OR EXISTS(SELECT 1 FROM purchase_access p WHERE p.checkout_id=c.id AND p.token_hash=?4 AND p.expires_at>CURRENT_TIMESTAMP) ORDER BY c.created_at DESC LIMIT 100',[a.kind==='user'?a.userId:null,a.key,proof.anonymous?`guest:${hash(proof.anonymous)}`:'none',proof.paid?hash(proof.paid):'none']).rows;
 return {items:rows.map(row=>({checkoutId:row.id,title:row.product_snapshot?.productTitle||'RaidGuild purchase',...collectibleView(row.id)}))};
}
export function publicCollectible(publicId:string){
 requireCollectibles();if(!/^0x[0-9a-f]{64}$/.test(publicId))throw new HttpError(404,'NOT_FOUND');
 const row=db().query('SELECT public_id,metadata,artwork_path,artwork_sha256 FROM collectible_receipts WHERE public_id=?1 AND token_uri IS NOT NULL AND EXISTS(SELECT 1 FROM collectible_transactions t WHERE t.receipt_id=collectible_receipts.id)',[publicId]).rows[0];
 if(!row)throw new HttpError(404,'NOT_FOUND');return row;
}
