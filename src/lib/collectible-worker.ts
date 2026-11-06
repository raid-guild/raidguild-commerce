import {randomUUID} from 'node:crypto';
import {db,tx} from './db';
import {id} from './security';
import {collectibleConfig,collectibleReadiness,collectibleEnabled} from './collectible-config';
import {prepareArtwork} from './collectible-artwork';
import {receiptChain,matchingIssuance,verifiedMintLog,NftError,type ReceiptChain} from './collectibles-chain';
const eligible=(checkout:any)=>checkout?.status==='paid'&&checkout.refunded_minor===0&&checkout.checkout_mode==='shopify_test'&&!!db().query("SELECT 1 FROM commerce_financial_events WHERE checkout_id=?1 AND kind='sale' AND source='shopify'",[checkout.id]).rowCount;
const safeCode=(e:any)=>e instanceof NftError?e.code:'NFT_PROVIDER_UNAVAILABLE';
export async function collectibleTick(options:{chain?:ReceiptChain;recheck?:(id:string)=>Promise<unknown>}={}){
 if(!collectibleEnabled()||collectibleReadiness().length)return false;
 if((options.chain||options.recheck)&&process.env.NODE_ENV==='production')throw new Error('TEST_ADAPTER_FORBIDDEN');
 const holder=randomUUID(),sql=db();
 const claimed=sql.query("UPDATE collectible_worker_lock SET holder=?1,expires_at=datetime(CURRENT_TIMESTAMP,'+2 minutes') WHERE id=1 AND (expires_at IS NULL OR expires_at<CURRENT_TIMESTAMP)",[holder]).rowCount;
 if(!claimed)return false;
 let row:any;
 const fenced=()=>{if(!sql.query('SELECT 1 FROM collectible_worker_lock WHERE id=1 AND holder=?1 AND expires_at>CURRENT_TIMESTAMP',[holder]).rowCount)throw new NftError('NFT_WORKER_LEASE_EXPIRED');};
 try{
  // Always reconcile persisted signed bytes before allocating another nonce.
  row=sql.query("SELECT r.* FROM collectible_receipts r JOIN collectible_transactions t ON t.receipt_id=r.id WHERE t.status IN ('signed','broadcast','confirmed') AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=CURRENT_TIMESTAMP) ORDER BY CASE t.status WHEN 'confirmed' THEN 1 ELSE 0 END,t.updated_at LIMIT 1").rows[0];
  if(!row&&sql.query("SELECT 1 FROM collectible_transactions WHERE status IN ('signed','broadcast','needs_review') LIMIT 1").rowCount)return false;
  if(!row)row=sql.query("SELECT * FROM collectible_receipts WHERE status IN ('queued','preparing') AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) ORDER BY created_at LIMIT 1").rows[0];
  if(!row)return false;
  const c=collectibleConfig(),chain=options.chain||receiptChain();
  let transaction=sql.query('SELECT * FROM collectible_transactions WHERE receipt_id=?1',[row.id]).rows[0];
  await chain.verify(!transaction);fenced();
  if(!transaction){
   const recheck=options.recheck||((id:string)=>import('./paid-checkout').then(p=>p.reconcileCheckout(id)));
   await recheck(row.checkout_id);fenced();
   let checkout=sql.query('SELECT * FROM checkout_attempts WHERE id=?1',[row.checkout_id]).rows[0];
   if(!eligible(checkout)){sql.query("UPDATE collectible_receipts SET status='cancelled',error_code='PURCHASE_NOT_ELIGIBLE',updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id]);return true;}
   if(row.chain_id&&(row.chain_id!==c.chainId||row.contract_address.toLowerCase()!==c.contract.toLowerCase()))throw new NftError('NFT_CONFIGURATION_CHANGED');
   sql.query("UPDATE collectible_receipts SET status='preparing',chain_id=?2,contract_address=?3,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id,c.chainId,c.contract]);
   row={...row,chain_id:c.chainId,contract_address:c.contract};
   if(!row.token_uri){const art=await prepareArtwork(row,checkout);fenced();sql.query('UPDATE collectible_receipts SET metadata=?2,token_uri=?3,artwork_path=?4,artwork_sha256=?5 WHERE id=?1',[row.id,art.metadata,art.tokenUri,art.artworkPath,art.artworkSha256]);row={...row,metadata:art.metadata,token_uri:art.tokenUri};}
   const issuance=await chain.issuance(row.public_id);fenced();
   if(!/^0x0{40}$/i.test(issuance[0]))throw new NftError('NFT_UNEXPECTED_EXISTING_ISSUANCE');
   // A durable pending transaction blocks every new signer nonce, including delayed jobs.
   if(sql.query("SELECT 1 FROM collectible_transactions WHERE status IN ('signed','broadcast','needs_review') LIMIT 1").rowCount)return false;
   const nonceFloor=Number(sql.query('SELECT MAX(nonce) n FROM collectible_transactions WHERE chain_id=?1 AND signer=?2',[c.chainId,chain.signer]).rows[0]?.n??-1)+1;
   const signed=await chain.sign(row,nonceFloor);fenced();
   checkout=sql.query('SELECT * FROM checkout_attempts WHERE id=?1',[row.checkout_id]).rows[0];
   if(!eligible(checkout))throw new NftError('NFT_PURCHASE_CHANGED_BEFORE_SIGNING');
   tx(db=>{fenced();if(!eligible(db.query('SELECT * FROM checkout_attempts WHERE id=?1',[row.checkout_id]).rows[0]))throw new NftError('NFT_PURCHASE_CHANGED_BEFORE_SIGNING');db.query("INSERT INTO collectible_transactions(id,receipt_id,chain_id,signer,nonce,tx_hash,raw_transaction,status) VALUES(?1,?2,?3,?4,?5,?6,?7,'signed')",[id('ntx'),row.id,c.chainId,signed.signer,signed.nonce,signed.hash,signed.raw]);db.query("UPDATE collectible_receipts SET status='signed',error_code=NULL WHERE id=?1",[row.id]);});
   transaction=sql.query('SELECT * FROM collectible_transactions WHERE receipt_id=?1',[row.id]).rows[0];
  }
  if(transaction.chain_id!==c.chainId||row.contract_address?.toLowerCase()!==c.contract.toLowerCase())throw new NftError('NFT_CONFIGURATION_CHANGED');
  const result=await chain.receipt(transaction.tx_hash);fenced();
  if(!result){
   if(transaction.status==='confirmed'){
    sql.query("UPDATE collectible_transactions SET status='broadcast',block_number=NULL,block_hash=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[transaction.id]);
    sql.query("UPDATE collectible_receipts SET status='broadcast',error_code='NFT_REORG_RECONCILING' WHERE id=?1",[row.id]);
   }
   if(await chain.nonce(transaction.signer,'latest')>transaction.nonce||await chain.nonce(transaction.signer)>transaction.nonce+1)throw new NftError('NFT_NONCE_CONFLICT');
   // Broadcast may time out. The persisted raw bytes/hash remain the only retry target.
   try{await chain.broadcast(transaction.raw_transaction)}catch{/* Look up the same hash on the next tick. */}
   fenced();sql.query("UPDATE collectible_transactions SET status='broadcast',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[transaction.id]);
   sql.query("UPDATE collectible_receipts SET status='broadcast',next_attempt_at=datetime(CURRENT_TIMESTAMP,'+20 seconds'),updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id]);return true;
  }
  if(result.status!=='success'){sql.query("UPDATE collectible_transactions SET status='reverted',block_number=?2,block_hash=?3,gas_used=?4,effective_gas_price=?5,fee_wei=?6 WHERE id=?1",[transaction.id,String(result.blockNumber),result.blockHash,String(result.gasUsed),String(result.effectiveGasPrice),String(result.gasUsed*result.effectiveGasPrice)]);throw new NftError('NFT_TRANSACTION_REVERTED');}
  const issuance=await chain.issuance(row.public_id);
  if(!matchingIssuance(row,issuance)||!verifiedMintLog(row,result))throw new NftError('NFT_ISSUANCE_MISMATCH');
  const head=await chain.head(),block=await chain.block(result.blockNumber);fenced();
  if(block.hash!==result.blockHash){sql.query("UPDATE collectible_receipts SET status='broadcast',next_attempt_at=datetime(CURRENT_TIMESTAMP,'+20 seconds') WHERE id=?1",[row.id]);return true;}
  const confirmed=head-result.blockNumber+1n>=BigInt(c.confirmations);
  sql.query("UPDATE collectible_transactions SET status=?2,block_number=?3,block_hash=?4,gas_used=?5,effective_gas_price=?6,fee_wei=?7,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[transaction.id,confirmed?'confirmed':'broadcast',String(result.blockNumber),result.blockHash,String(result.gasUsed),String(result.effectiveGasPrice),String(result.gasUsed*result.effectiveGasPrice)]);
  sql.query("UPDATE collectible_receipts SET status=?2,error_code=NULL,next_attempt_at=datetime(CURRENT_TIMESTAMP,?3),updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id,confirmed?'confirmed':'broadcast',confirmed?'+1 day':'+20 seconds']);
  return true;
 }catch(e){
  if(row){const code=safeCode(e),review=e instanceof NftError&&!['NFT_GAS_PRICE_LIMIT','NFT_INSUFFICIENT_GAS_BALANCE','NFT_WORKER_LEASE_EXPIRED'].includes(code);try{fenced();sql.query("UPDATE collectible_receipts SET status=CASE WHEN ?3 THEN 'needs_review' ELSE status END,error_code=?2,next_attempt_at=datetime(CURRENT_TIMESTAMP,'+1 minute'),updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id,code,review]);if(review)sql.query("UPDATE collectible_transactions SET status='needs_review' WHERE receipt_id=?1 AND status NOT IN ('confirmed','reverted')",[row.id]);}catch{/* A new fenced worker owns recovery. */}}
  return false;
 }finally{sql.query('UPDATE collectible_worker_lock SET holder=NULL,expires_at=NULL WHERE id=1 AND holder=?1',[holder]);}
}
