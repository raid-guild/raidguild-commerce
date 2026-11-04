import { db, tx, type Sql } from './db';
import { Actor, HttpError, canCreate, canonicalHash, guestToken, hash, id, requireManager, requireUser, token } from './security';

export type ProductBody = { title: string; description: string; type: 'physical'|'digital'; priceMinor: number; currency: 'USD'; image: string; providerRef?: string; capability?: string; rightsConfirmed: boolean };
function validBody(input: unknown): ProductBody {
  const b = input as Partial<ProductBody>;
  if (!b || typeof b.title!=='string' || !b.title.trim() || typeof b.description!=='string' || !['physical','digital'].includes(b.type||'') || !Number.isInteger(b.priceMinor) || b.priceMinor!<0 || b.priceMinor!>10000000 || b.currency!=='USD' || typeof b.image!=='string' || b.rightsConfirmed!==true || (b.type==='digital' && !b.capability)) throw new HttpError(422,'INVALID_PRODUCT');
  return { title:b.title.trim(), description:b.description, type:b.type!, priceMinor:b.priceMinor!, currency:'USD', image:b.image, providerRef:b.providerRef, capability:b.capability, rightsConfirmed:true };
}
export async function audit(sql: Sql,a:Actor,action:string,resourceId?:string,detail:Record<string,unknown>={}) { await sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES($1,$2,$3,$4,$5)',[id('evt'),a.key,action,resourceId||null,detail]); }
export async function idem<T>(a:Actor,op:string,key:string|undefined,payload:unknown,fn:(sql:Sql)=>Promise<{status:number;data:T}>):Promise<{status:number;data:T}> {
  if (!key || key.length>128 || key.length<8) throw new HttpError(400,'IDEMPOTENCY_KEY_REQUIRED');
  const h=canonicalHash(payload);
  return tx(async sql=>{
    await sql.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${a.key}:${op}:${key}`]);
    const found=await sql.query('SELECT * FROM idempotency WHERE actor_key=$1 AND operation=$2 AND idem_key=$3',[a.key,op,key]);
    if(found.rowCount) { if(found.rows[0].request_hash!==h) throw new HttpError(409,'IDEMPOTENCY_CONFLICT'); return {status:found.rows[0].status,data:found.rows[0].response as T}; }
    const result=await fn(sql);
    await sql.query('INSERT INTO idempotency(actor_key,operation,idem_key,request_hash,status,response) VALUES($1,$2,$3,$4,$5,$6)',[a.key,op,key,h,result.status,JSON.stringify(result.data)]);
    return result;
  });
}
export async function catalog() {
  const r=await db().query("SELECT o.id,o.slug,o.creator_id,o.published_revision revision,r.body FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.published_revision WHERE o.published_revision IS NOT NULL ORDER BY o.updated_at DESC");
  return r.rows;
}
export async function product(idOrSlug:string) {
  const r=await db().query("SELECT o.id,o.slug,o.creator_id,o.published_revision revision,r.body FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.published_revision WHERE o.published_revision IS NOT NULL AND (o.id=$1 OR o.slug=$1)",[idOrSlug]);
  if(!r.rowCount) throw new HttpError(404,'NOT_FOUND'); return r.rows[0];
}
export async function ownSubmissions(a:Actor) {
  const uid=a.kind==='agent'&&a.scopes.includes('submissions:write:own')&&a.creatorId?a.creatorId:requireUser(a); const r=await db().query('SELECT o.*, r.body FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.current_revision WHERE o.creator_id=$1 ORDER BY o.updated_at DESC',[uid]); return r.rows;
}
export async function reviewQueue(a:Actor) {
  requireManager(a); const r=await db().query("SELECT o.*, r.body,r.body_hash FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.current_revision WHERE o.status IN ('submitted','approved','publishing','failed') ORDER BY o.updated_at DESC"); return r.rows;
}
export async function submission(a:Actor,offeringId:string) {
  const r=await db().query('SELECT o.*,r.body,r.body_hash FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.current_revision WHERE o.id=$1',[offeringId]);
  if(!r.rowCount) throw new HttpError(404,'NOT_FOUND');
  if (!(a.kind==='user' && a.roles.includes('manager')) && !(a.kind==='user'&&a.userId===r.rows[0].creator_id) && !(a.kind==='agent'&&a.scopes.includes('submissions:write:own')&&a.creatorId===r.rows[0].creator_id)) throw new HttpError(404,'NOT_FOUND');
  return r.rows[0];
}
export async function createSubmission(sql:Sql,a:Actor,input:unknown) {
  if(!canCreate(a)) throw new HttpError(403,'CREATOR_REQUIRED');
  const body=validBody(input); const offeringId=id('off'); const creatorId=a.creatorId||a.userId!;
  if(a.kind==='agent' && a.creatorId!==creatorId) throw new HttpError(403,'CREATOR_SCOPE');
  await sql.query('INSERT INTO offerings(id,creator_id) VALUES($1,$2)',[offeringId,creatorId]);
  await sql.query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES($1,1,$2,$3)',[offeringId,JSON.stringify(body),canonicalHash(body)]);
  await audit(sql,a,'submission.create',offeringId);
  return {id:offeringId,revision:1,status:'draft'};
}
export async function editSubmission(sql:Sql,a:Actor,offeringId:string,input:{expectedRevision:number; body:unknown}) {
  if(!canCreate(a)) throw new HttpError(403,'CREATOR_REQUIRED');
  const r=await sql.query('SELECT * FROM offerings WHERE id=$1 FOR UPDATE',[offeringId]);
  if(!r.rowCount||r.rows[0].creator_id!==(a.creatorId||a.userId)) throw new HttpError(404,'NOT_FOUND');
  if(r.rows[0].current_revision!==input.expectedRevision) throw new HttpError(409,'STALE_REVISION');
  if(!['draft','changes_requested','approved','published','failed'].includes(r.rows[0].status)) throw new HttpError(409,'INVALID_STATE');
  const body=validBody(input.body); const rev=input.expectedRevision+1;
  await sql.query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES($1,$2,$3,$4)',[offeringId,rev,JSON.stringify(body),canonicalHash(body)]);
  await sql.query("UPDATE offerings SET current_revision=$2,status='draft',approved_revision=NULL,updated_at=now() WHERE id=$1",[offeringId,rev]);
  await audit(sql,a,'submission.edit',offeringId,{revision:rev});
  return {id:offeringId,revision:rev,status:'draft'};
}
export async function submitSubmission(sql:Sql,a:Actor,offeringId:string,expectedRevision:number) {
  if(!canCreate(a)) throw new HttpError(403,'CREATOR_REQUIRED');
  if(a.kind==='agent'&&!a.scopes.includes('submissions:submit')) throw new HttpError(403,'SCOPE_REQUIRED');
  const r=await sql.query('SELECT * FROM offerings WHERE id=$1 FOR UPDATE',[offeringId]);
  if(!r.rowCount||r.rows[0].creator_id!==(a.creatorId||a.userId)) throw new HttpError(404,'NOT_FOUND');
  if(r.rows[0].current_revision!==expectedRevision) throw new HttpError(409,'STALE_REVISION');
  if(!['draft','changes_requested'].includes(r.rows[0].status)) throw new HttpError(409,'INVALID_STATE');
  await sql.query("UPDATE offerings SET status='submitted',updated_at=now() WHERE id=$1",[offeringId]);
  await audit(sql,a,'submission.submit',offeringId,{revision:expectedRevision});
  return {id:offeringId,revision:expectedRevision,status:'submitted'};
}
export async function reviewSubmission(sql:Sql,a:Actor,offeringId:string,input:{expectedRevision:number;decision:'approve'|'changes_requested';reason:string}) {
  const manager=requireManager(a);
  const r=await sql.query('SELECT o.*,rev.body_hash FROM offerings o JOIN offering_revisions rev ON rev.offering_id=o.id AND rev.revision=o.current_revision WHERE o.id=$1 FOR UPDATE OF o',[offeringId]);
  if(!r.rowCount) throw new HttpError(404,'NOT_FOUND'); const o=r.rows[0];
  if(o.creator_id===manager) throw new HttpError(403,'SELF_REVIEW');
  if(o.status!=='submitted'||o.current_revision!==input.expectedRevision) throw new HttpError(409,'STALE_OR_INVALID_REVIEW');
  if(!['approve','changes_requested'].includes(input.decision)||typeof input.reason!=='string'||!input.reason.trim()) throw new HttpError(422,'INVALID_REVIEW');
  const status=input.decision==='approve'?'approved':'changes_requested';
  await sql.query('INSERT INTO reviews(id,offering_id,revision,body_hash,reviewer_id,decision,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',[id('rev'),offeringId,o.current_revision,o.body_hash,manager,input.decision,input.reason]);
  await sql.query('UPDATE offerings SET status=$2,approved_revision=$3,updated_at=now() WHERE id=$1',[offeringId,status,input.decision==='approve'?o.current_revision:null]);
  await audit(sql,a,'submission.review',offeringId,{revision:o.current_revision,decision:input.decision});
  return {id:offeringId,revision:o.current_revision,status};
}
export async function previewPublication(a:Actor,offeringId:string) {
  requireManager(a);
  const r=await db().query('SELECT o.*,r.body_hash,r.body FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.current_revision WHERE o.id=$1',[offeringId]);
  if(!r.rowCount) throw new HttpError(404,'NOT_FOUND'); const o=r.rows[0];
  if(o.status!=='approved'||o.approved_revision!==o.current_revision) throw new HttpError(409,'NOT_APPROVED');
  return {offeringId,revision:o.current_revision,hash:o.body_hash,mode:'demo',title:o.body.title};
}
export async function publish(sql:Sql,a:Actor,offeringId:string,expectedRevision:number) {
  requireManager(a);
  const r=await sql.query('SELECT * FROM offerings WHERE id=$1 FOR UPDATE',[offeringId]);
  if(!r.rowCount) throw new HttpError(404,'NOT_FOUND'); const o=r.rows[0];
  if(!['approved','failed'].includes(o.status)||o.current_revision!==expectedRevision||o.approved_revision!==expectedRevision) throw new HttpError(409,'NOT_APPROVED_REVISION');
  const existing=await sql.query("SELECT id,status,attempts FROM jobs WHERE kind='publish' AND aggregate_id=$1 AND payload->>'revision'=$2 FOR UPDATE",[offeringId,String(expectedRevision)]);
  let jobId=id('job');
  if(existing.rowCount){if(existing.rows[0].status!=='failed'||existing.rows[0].attempts<5) throw new HttpError(409,'PUBLICATION_ALREADY_QUEUED');jobId=existing.rows[0].id;await sql.query("UPDATE jobs SET status='queued',attempts=0,error=NULL,updated_at=now() WHERE id=$1",[jobId]);}
  else await sql.query("INSERT INTO jobs(id,kind,aggregate_id,payload) VALUES($1,'publish',$2,$3)",[jobId,offeringId,JSON.stringify({revision:expectedRevision})]);
  await sql.query("UPDATE offerings SET status='publishing',updated_at=now() WHERE id=$1",[offeringId]);
  await audit(sql,a,existing.rowCount?'publication.retry':'publication.queue',offeringId,{revision:expectedRevision,jobId});
  return {operationId:jobId,status:'queued'};
}
export async function operation(a:Actor,jobId:string) {
  requireManager(a); const r=await db().query('SELECT id,status,attempts,error,aggregate_id FROM jobs WHERE id=$1',[jobId]); if(!r.rowCount) throw new HttpError(404,'NOT_FOUND'); return r.rows[0];
}

export async function createCart(sql:Sql,a:Actor) {
  const cartId=id('cart'), raw=token();
  await sql.query('INSERT INTO carts(id,token_hash,owner_user_id) VALUES($1,$2,$3)',[cartId,hash(raw),a.kind==='user'?a.userId:null]);
  return {id:cartId,cartToken:raw,lines:[]};
}
export async function ownedCart(sql:Sql,a:Actor,cartId:string,raw?:string,lock=false) {
  const r=await sql.query(`SELECT * FROM carts WHERE id=$1 ${lock?'FOR UPDATE':''}`,[cartId]);
  if(!r.rowCount || !(raw && hash(raw)===r.rows[0].token_hash) && !(a.kind==='user' && r.rows[0].owner_user_id===a.userId)) throw new HttpError(404,'NOT_FOUND');
  return r.rows[0];
}
export async function updateCart(sql:Sql,a:Actor,cartId:string,raw:string|undefined,lines:unknown) {
  await ownedCart(sql,a,cartId,raw,true);
  if(!Array.isArray(lines)||lines.length>20||!lines.every((l)=>typeof l==='object'&&l!==null&&typeof l.productId==='string'&&Number.isInteger(l.quantity)&&l.quantity>=1&&l.quantity<=10)) throw new HttpError(422,'INVALID_CART');
  const ids=lines.map(l=>l.productId); const found=await sql.query("SELECT id FROM offerings WHERE id=ANY($1) AND published_revision IS NOT NULL",[ids]);
  if(new Set(ids).size!==ids.length||found.rowCount!==ids.length) throw new HttpError(422,'UNAVAILABLE_PRODUCT');
  await sql.query('UPDATE carts SET lines=$2,updated_at=now() WHERE id=$1',[cartId,JSON.stringify(lines)]);
  return {id:cartId,lines};
}
export async function checkout(sql:Sql,a:Actor,cartId:string,raw:string|undefined,email:string) {
  const cart=await ownedCart(sql,a,cartId,raw,true);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(422,'INVALID_EMAIL');
  const prior=await sql.query('SELECT * FROM orders WHERE cart_id=$1',[cartId]);
  if(prior.rowCount){const o=prior.rows[0];if(o.email.toLowerCase()!==email.toLowerCase()) throw new HttpError(409,'CART_ALREADY_CHECKED_OUT');return {orderId:o.id,status:o.status,totalMinor:o.total_minor,currency:'USD',lines:o.lines,mode:'demo'};}
  if(!Array.isArray(cart.lines)||!cart.lines.length) throw new HttpError(422,'EMPTY_CART');
  const purchased=[]; let total=0;
  for(const l of cart.lines){
    const r=await sql.query("SELECT o.id,o.published_revision revision,r.body FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.published_revision WHERE o.id=$1 AND o.published_revision IS NOT NULL",[l.productId]);
    if(!r.rowCount) throw new HttpError(409,'UNAVAILABLE_PRODUCT');
    const p=r.rows[0]; const amount=p.body.priceMinor*l.quantity; total+=amount;
    purchased.push({lineId:id('line'),productId:p.id,revision:p.revision,title:p.body.title,type:p.body.type,quantity:l.quantity,priceMinor:p.body.priceMinor,amountMinor:amount,capability:p.body.capability||null});
  }
  const orderId=id('ord');
  await sql.query('INSERT INTO orders(id,cart_id,owner_user_id,email,total_minor,lines) VALUES($1,$2,$3,$4,$5,$6)',[orderId,cartId,a.kind==='user'?a.userId:null,email,total,JSON.stringify(purchased)]);
  await audit(sql,a,'checkout.create',orderId,{totalMinor:total});
  return {orderId,status:'pending',totalMinor:total,currency:'USD',lines:purchased,mode:'demo'};
}
export async function confirmDemoPayment(sql:Sql,a:Actor,orderId:string,raw:string|undefined) {
  const r=await sql.query('SELECT o.*,c.token_hash FROM orders o JOIN carts c ON c.id=o.cart_id WHERE o.id=$1 FOR UPDATE OF o',[orderId]);
  if(!r.rowCount||!(raw && hash(raw)===r.rows[0].token_hash) && !(a.kind==='user'&&r.rows[0].owner_user_id===a.userId)) throw new HttpError(404,'NOT_FOUND');
  const o=r.rows[0]; if(o.status==='paid') return {orderId,status:'paid'};
  await sql.query("UPDATE orders SET status='paid',paid_at=now() WHERE id=$1",[orderId]);
  for(const l of o.lines) if(l.type==='digital') await sql.query("INSERT INTO entitlements(id,order_id,line_id,product_id,capability) VALUES($1,$2,$3,$4,$5) ON CONFLICT(order_id,line_id) DO NOTHING",[id('ent'),orderId,l.lineId,l.productId,l.capability||`download:${l.productId}`]);
  const claim=token();
  await sql.query("INSERT INTO claims(id,order_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 day')",[id('claim'),orderId,hash(claim)]);
  await sql.query('INSERT INTO outbox(id,kind,payload) VALUES($1,$2,$3)',[id('out'),'demo_receipt',JSON.stringify({orderId,email:o.email,claim})]);
  await audit(sql,a,'payment.demo_confirm',orderId);
  return {orderId,status:'paid'};
}
export async function order(a:Actor,orderId:string,cartRaw?:string,claimRaw?:string) {
  const r=await db().query('SELECT o.*,c.token_hash cart_hash FROM orders o JOIN carts c ON c.id=o.cart_id WHERE o.id=$1',[orderId]);
  if(!r.rowCount) throw new HttpError(404,'NOT_FOUND'); const o=r.rows[0];
  const permitted=(a.kind==='user'&&o.owner_user_id===a.userId)||(cartRaw&&hash(cartRaw)===o.cart_hash)||(claimRaw&&await db().query('SELECT 1 FROM guest_access WHERE token_hash=$1 AND order_id=$2 AND expires_at>now()',[hash(claimRaw),orderId]).then(x=>!!x.rowCount));
  if(!permitted) throw new HttpError(404,'NOT_FOUND');
  return {id:o.id,status:o.status,totalMinor:o.total_minor,currency:'USD',lines:o.lines};
}
export async function redeemClaim(sql:Sql,raw:string) {
  const r=await sql.query('UPDATE claims SET consumed_at=now() WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() RETURNING order_id',[hash(raw)]);
  if(!r.rowCount) throw new HttpError(400,'INVALID_CLAIM');
  const guest=token();
  await sql.query("INSERT INTO guest_access(token_hash,order_id,expires_at) VALUES($1,$2,now()+interval '7 days')",[hash(guest),r.rows[0].order_id]);
  return {guestToken:guest,orderId:r.rows[0].order_id};
}
export async function library(a:Actor,claimRaw?:string) {
  const uid=a.kind==='user'?a.userId:null;
  const guest=claimRaw?hash(claimRaw):null;
  const r=await db().query("SELECT e.id,e.order_id,e.line_id,e.product_id,e.capability,e.status,o.lines FROM entitlements e JOIN orders o ON o.id=e.order_id LEFT JOIN guest_access g ON g.order_id=o.id AND g.token_hash=$2 AND g.expires_at>now() WHERE (o.owner_user_id=$1 AND $1 IS NOT NULL) OR g.token_hash IS NOT NULL ORDER BY e.created_at DESC",[uid,guest]);
  return r.rows.map(row=>({id:row.id,orderId:row.order_id,lineId:row.line_id,productId:row.product_id,capability:row.capability,status:row.status,title:row.lines.find((l:{lineId:string})=>l.lineId===row.line_id)?.title}));
}
export async function refundLine(sql:Sql,a:Actor,orderId:string,lineId:string,reason:string) {
  requireManager(a); if(!reason?.trim()) throw new HttpError(422,'REASON_REQUIRED');
  const r=await sql.query('SELECT lines,status FROM orders WHERE id=$1 FOR UPDATE',[orderId]);
  if(!r.rowCount||r.rows[0].status!=='paid') throw new HttpError(404,'NOT_FOUND');
  if(!r.rows[0].lines.some((l:{lineId:string})=>l.lineId===lineId)) throw new HttpError(404,'NOT_FOUND');
  await sql.query("UPDATE entitlements SET status='revoked' WHERE order_id=$1 AND line_id=$2",[orderId,lineId]);
  await audit(sql,a,'refund.demo_line',orderId,{lineId,reason});
  return {orderId,lineId,status:'refunded_demo'};
}
