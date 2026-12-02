import {createHash,timingSafeEqual} from 'node:crypto';
import {db,tx,type Sql} from './db';
import {createPaidDraft,readDraftStatus,shopDomain,verifyContributionVariant,verifyRecoverableDraft} from './shopify-admin';
import {canonicalHash,HttpError,id} from './security';

export type ContributionAuthorization={schemaVersion:1;authorizationId:string;environment:'shopify_test'|'shopify_live';policyVersion?:string|null;portalIssuer:string;portalUserId:string;planKey:string;periodKey:string;currency:'USD';amountMinor:number;receiptEmail:string;authorizedAt:string;authorizationExpiresAt:string};
type EconomicEvent={schemaVersion:1;eventId:string;type:'capture_verified'|'refund_verified'|'card_evidence_verified';environment:'shopify_test'|'shopify_live';authorizationId:string;commerceCheckoutId:string;shopDomain:string;orderId:string;currency:'USD';productSubtotalMinor:number;taxMinor:number;cumulativeRefundedSubtotalMinor:number;cumulativeRefundedTaxMinor:number;occurredAt:string;verifiedAt:string;cardCaptureVerified?:boolean;capturedAt?:string;cardEvidenceHeld?:true};
const gid=/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/;
const productGid=/^gid:\/\/shopify\/Product\/[1-9][0-9]{0,19}$/;
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const money=(v:{amount:string;currencyCode:string}|undefined):number|null=>{
  if(!v||v.currencyCode!=='USD'||!/^\d+(\.\d{1,2})?$/.test(v.amount))return null;
  const n=Math.round(Number(v.amount)*100);return Number.isSafeInteger(n)?n:null;
};
export function contributionMode():boolean{
  const mode=process.env.MEMBER_CONTRIBUTION_MODE||'disabled';
  if(!['disabled','shopify_test','shopify_live'].includes(mode))throw new HttpError(503,'INVALID_MEMBER_CONTRIBUTION_MODE');
  return mode!=='disabled';
}
function requireMode(environment:'shopify_test'|'shopify_live'){
  if(!contributionMode())throw new HttpError(503,'MEMBER_CONTRIBUTION_DISABLED');
  if(environment==='shopify_test'&&(process.env.MEMBER_CONTRIBUTION_MODE!=='shopify_test'||process.env.APP_MODE!=='preview'||process.env.COMMERCE_CHECKOUT_MODE!=='shopify_test'))throw new HttpError(503,'MEMBER_CONTRIBUTION_TEST_DISABLED');
  if(environment==='shopify_live'&&(process.env.MEMBER_CONTRIBUTION_MODE!=='shopify_live'||process.env.MEMBER_CONTRIBUTION_LIVE_ENABLED!=='true'||!process.env.MEMBER_CONTRIBUTION_LIVE_POLICY_VERSION||process.env.COMMERCE_CHECKOUT_MODE!=='live'))throw new HttpError(503,'MEMBER_CONTRIBUTION_LIVE_DISABLED');
}
export function authorizedContributionService(headers:Headers):boolean{
  const configured=process.env.PARTICIPATION_CONTRIBUTION_CHECKOUT_KEY;
  const supplied=headers.get('authorization')?.replace(/^Bearer /,'');
  if(!configured||!supplied)return false;
  const a=Buffer.from(configured),b=Buffer.from(supplied);
  return a.length===b.length&&timingSafeEqual(a,b);
}
function mapping(amountMinor:number){
  const productId=process.env.MEMBER_CONTRIBUTION_PRODUCT_GID;
  let variants:Record<string,unknown>;
  try{variants=JSON.parse(process.env.MEMBER_CONTRIBUTION_VARIANTS_JSON||'{}')}catch{throw new HttpError(503,'CONTRIBUTION_VARIANTS_INVALID')}
  const variantId=variants[String(amountMinor)];
  if(!productId||!productGid.test(productId)||typeof variantId!=='string'||!gid.test(variantId))throw new HttpError(503,'CONTRIBUTION_PRODUCT_NOT_CONFIGURED');
  return {productId,variantId};
}
export function validateContributionAuthorization(value:unknown,allowExpired=false):ContributionAuthorization{
  if(!value||typeof value!=='object')throw new HttpError(422,'INVALID_CONTRIBUTION_AUTHORIZATION');
  const a=value as Record<string,unknown>;
  if(a.schemaVersion!==1||!['shopify_test','shopify_live'].includes(String(a.environment))||a.currency!=='USD'||
    (a.environment==='shopify_live'&&(!a.policyVersion||a.policyVersion!==process.env.MEMBER_CONTRIBUTION_LIVE_POLICY_VERSION))||
    typeof a.authorizationId!=='string'||!/^[0-9a-f-]{36}$/i.test(a.authorizationId)||
    typeof a.portalIssuer!=='string'||a.portalIssuer!==process.env.PARTICIPATION_PORTAL_ISSUER||
    typeof a.portalUserId!=='string'||!a.portalUserId||a.portalUserId.length>128||
    typeof a.amountMinor!=='number'||a.amountMinor<2000||a.amountMinor>20000||a.amountMinor%2000!==0||
    a.planKey!==`member_share_${a.amountMinor/100}`||
    typeof a.periodKey!=='string'||!/^\d{4}-\d{2}$/.test(a.periodKey)||
    typeof a.receiptEmail!=='string'||!emailPattern.test(a.receiptEmail)||a.receiptEmail.length>254||
    typeof a.authorizedAt!=='string'||typeof a.authorizationExpiresAt!=='string'||
    !Number.isFinite(Date.parse(a.authorizedAt))||!Number.isFinite(Date.parse(a.authorizationExpiresAt))||
    Date.parse(a.authorizedAt)>Date.now()+60_000||(!allowExpired&&Date.parse(a.authorizationExpiresAt)<Date.now())||
    Date.parse(a.authorizationExpiresAt)-Date.parse(a.authorizedAt)>11*60_000)throw new HttpError(422,'INVALID_CONTRIBUTION_AUTHORIZATION');
  return a as ContributionAuthorization;
}
export async function beginContributionCheckout(input:unknown){
  const a=validateContributionAuthorization(input,true),requestHash=canonicalHash(a);
  requireMode(a.environment);
  db().query("UPDATE member_contribution_checkouts SET status='needs_review',error_code='DRAFT_PREPARATION_STALE',updated_at=CURRENT_TIMESTAMP WHERE authorization_id=?1 AND status='creating' AND created_at<datetime(CURRENT_TIMESTAMP,'-15 minutes')",[a.authorizationId]);
  const existing=db().query('SELECT * FROM member_contribution_checkouts WHERE authorization_id=?1',[a.authorizationId]).rows[0];
  if(existing){if(existing.request_hash!==requestHash)throw new HttpError(409,'CONTRIBUTION_AUTHORIZATION_CONFLICT');return publicContributionCheckout(existing);}
  validateContributionAuthorization(a);
  const mapped=mapping(a.amountMinor);
  await verifyContributionVariant(mapped.variantId,mapped.productId,a.amountMinor);
  const {checkout,created}=tx(sql=>{
    const again=sql.query('SELECT * FROM member_contribution_checkouts WHERE authorization_id=?1',[a.authorizationId]).rows[0];
    if(again){if(again.request_hash!==requestHash)throw new HttpError(409,'CONTRIBUTION_AUTHORIZATION_CONFLICT');return {checkout:again,created:false};}
    const checkoutId=id('mcc');
    sql.query('INSERT INTO member_contribution_checkouts(id,authorization_id,request_hash,portal_issuer,portal_user_id,plan_key,period_key,amount_minor,email,variant_id,product_id,environment,policy_version) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)',[checkoutId,a.authorizationId,requestHash,a.portalIssuer,a.portalUserId,a.planKey,a.periodKey,a.amountMinor,a.receiptEmail,mapped.variantId,mapped.productId,a.environment,a.policyVersion||null]);
    return {checkout:sql.query('SELECT * FROM member_contribution_checkouts WHERE id=?1',[checkoutId]).rows[0],created:true};
  });
  if(!created||checkout.status!=='creating')return publicContributionCheckout(checkout);
  let draft;
  try{draft=await createPaidDraft({checkoutId:checkout.id,variantId:checkout.variant_id,amountMinor:checkout.amount_minor,email:checkout.email});}
  catch(error){db().query("UPDATE member_contribution_checkouts SET status='needs_review',error_code='DRAFT_CREATE_OUTCOME_UNKNOWN',updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkout.id]);throw error;}
  db().query("UPDATE member_contribution_checkouts SET shopify_draft_id=?2,invoice_url=?3,status='pending',updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkout.id,draft.id,draft.invoiceUrl]);
  return publicContributionCheckout(db().query('SELECT * FROM member_contribution_checkouts WHERE id=?1',[checkout.id]).rows[0]);
}
function publicContributionCheckout(row:Record<string,any>){return {commerceCheckoutId:row.id,status:row.status,checkoutUrl:row.status==='pending'?row.invoice_url:null,environment:row.environment};}
export function contributionCheckoutByWebhook(payload:any):string|null{
  const attr=Array.isArray(payload?.note_attributes)?payload.note_attributes.find((v:any)=>v?.name==='rg_commerce_checkout_id')?.value:null;
  if(typeof attr==='string'&&/^mcc_[0-9a-f-]{36}$/i.test(attr))return db().query('SELECT id FROM member_contribution_checkouts WHERE id=?1',[attr]).rows[0]?.id||null;
  const orderId=payload?.order_id??payload?.id;
  if(!/^[1-9][0-9]{0,19}$/.test(String(orderId)))return null;
  return db().query('SELECT id FROM member_contribution_checkouts WHERE shopify_order_id=?1',[`gid://shopify/Order/${orderId}`]).rows[0]?.id||null;
}
function event(sql:Sql,row:Record<string,any>,kind:EconomicEvent['type'],orderId:string,refunded:number,refundedTax:number,tax:number,sourceKey:string,occurredAt:string,cardProof?:{verified:boolean;capturedAt:string;held?:true}){
  const eventId=createHash('sha256').update(sourceKey).digest('hex');
  const payload:EconomicEvent={schemaVersion:1,eventId,type:kind,environment:row.environment,authorizationId:row.authorization_id,commerceCheckoutId:row.id,
    shopDomain:shopDomain(),orderId,currency:'USD',productSubtotalMinor:row.amount_minor,taxMinor:tax,cumulativeRefundedSubtotalMinor:refunded,cumulativeRefundedTaxMinor:refundedTax,
    occurredAt,verifiedAt:new Date().toISOString(),...(cardProof?{cardCaptureVerified:cardProof.verified,capturedAt:cardProof.capturedAt,...(cardProof.held?{cardEvidenceHeld:true as const}:{})}:{})};
  const inserted=sql.query('INSERT INTO member_contribution_events(id,source_key,checkout_id,kind,payload) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(source_key) DO NOTHING',[id('mce'),sourceKey,row.id,kind,payload]);
  if(inserted.rowCount)sql.query('INSERT INTO member_contribution_outbox(id,event_id,checkout_id,payload) VALUES(?1,?2,?3,?4)',[id('mco'),eventId,row.id,payload]);
}
function markContributionReview(checkoutId:string,code:string){
  tx(sql=>{
    const row=sql.query("UPDATE member_contribution_checkouts SET status='needs_review',error_code=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status NOT IN ('disputed','needs_review') RETURNING *",[checkoutId,code]).rows[0];
    if(!row||row.environment!=='shopify_live'||!row.shopify_order_id||!row.captured_at)return;
    event(sql,row,'card_evidence_verified',row.shopify_order_id,row.refunded_subtotal_minor,row.refunded_tax_minor,row.tax_minor,
      `${row.environment}:${shopDomain()}:${row.shopify_order_id}:card_evidence_verified:hold:${code}:${row.refunded_subtotal_minor}:${row.refunded_tax_minor}:${row.captured_at}`,
      row.captured_at,{verified:false,capturedAt:row.captured_at,held:true});
  });
}
export async function reconcileContributionCheckout(checkoutId:string){
  // Stored invoices must continue reconciling even when new checkout creation
  // is disabled. A feature switch cannot erase a payable live invoice.
  const row=db().query('SELECT * FROM member_contribution_checkouts WHERE id=?1',[checkoutId]).rows[0];
  if(!row?.shopify_draft_id)throw new HttpError(404,'CONTRIBUTION_CHECKOUT_NOT_FOUND');
  if(row.status==='disputed'||row.status==='needs_review')return {id:row.id,status:row.status};
  try{await verifyRecoverableDraft(row.shopify_draft_id,{checkoutId:row.id,email:row.email,variantId:row.variant_id,amountMinor:row.amount_minor,strictNoDiscount:true});}
  catch(error){
    if(error instanceof HttpError&&['DRAFT_RECOVERY_MISMATCH','DRAFT_DISCOUNT_MISMATCH'].includes(error.code))markContributionReview(row.id,error.code);
    throw error;
  }
  const draft=await readDraftStatus(row.shopify_draft_id),order=draft.order;
  if(!order)return {id:row.id,status:row.status};
  const invalid=(code:string):never=>{markContributionReview(row.id,code);throw new HttpError(409,code)};
  const lines=order.lineItems?.nodes,received=money(order.totalReceivedSet?.shopMoney),refunded=money(order.totalRefundedSet?.shopMoney),tax=money(order.totalTaxSet?.shopMoney),currentTax=money(order.currentTotalTaxSet?.shopMoney),subtotal=money(order.subtotalPriceSet?.shopMoney),shipping=money(order.totalShippingPriceSet?.shopMoney),discount=money(order.totalDiscountsSet?.shopMoney),total=money(order.totalPriceSet?.shopMoney);
  if(order.test!==(row.environment==='shopify_test')||!/^gid:\/\/shopify\/Order\/[1-9][0-9]{0,19}$/.test(order.id)||order.email?.toLowerCase()!==row.email.toLowerCase()||lines?.length!==1||lines[0].variant?.id!==row.variant_id||lines[0].quantity!==1||lines[0].requiresShipping!==false||money(lines[0].originalTotalSet?.shopMoney)!==row.amount_minor||money(lines[0].discountedTotalSet?.shopMoney)!==row.amount_minor||money(lines[0].totalDiscountSet?.shopMoney)!==0||subtotal!==row.amount_minor||shipping!==0||discount!==0||tax===null||currentTax===null||currentTax>tax||total===null||total!==row.amount_minor+tax||received===null||refunded===null||refunded>total)return invalid('CONTRIBUTION_ORDER_MISMATCH');
  if(!order.transactionsCount||order.transactionsCount.count!==order.transactions?.length||order.transactions.length>20)return invalid('CONTRIBUTION_TRANSACTIONS_INCOMPLETE');
  const captures=order.transactions.filter(t=>t.status==='SUCCESS'&&['SALE','CAPTURE'].includes(t.kind));
  const captured=captures.reduce((sum,t)=>sum+(money(t.amountSet?.shopMoney)||0),0);
  if(!['PAID','PARTIALLY_REFUNDED','REFUNDED'].includes(order.displayFinancialStatus||''))return {id:row.id,status:row.status};
  if(captured!==total||received!==total||!captures.length)return invalid('CONTRIBUTION_CAPTURE_NOT_VERIFIED');
  if(row.environment==='shopify_live'&&captures.some(t=>t.manualPaymentGateway!==false||t.test!==false||!t.gateway||!Number.isFinite(Date.parse(t.processedAt||t.createdAt||''))))return invalid('CONTRIBUTION_LIVE_CAPTURE_UNVERIFIED');
  // This evidence only classifies the finance export. Checkout acceptance and
  // Portal delivery continue to follow the existing capture verification.
  const cardCaptureVerified=row.environment==='shopify_live'&&captures.every(t=>{
    if(t.paymentDetails?.__typename)return t.paymentDetails.__typename==='CardPaymentDetails';
    const parent=t.kind==='CAPTURE'?t.parentTransaction:null;
    return parent?.kind==='AUTHORIZATION'&&parent.status==='SUCCESS'&&parent.manualPaymentGateway===false&&parent.test===false&&parent.gateway===t.gateway&&parent.paymentDetails?.__typename==='CardPaymentDetails';
  });
  const captureTime=Math.max(...captures.map(t=>Date.parse(t.processedAt||t.createdAt||'')));
  const capturedAt=Number.isFinite(captureTime)?new Date(captureTime).toISOString():null;
  const refundedTax=tax!-currentTax!,refundedSubtotal=refunded!-refundedTax;
  if(refundedSubtotal<0||refundedSubtotal>row.amount_minor)return invalid('CONTRIBUTION_REFUND_ALLOCATION_UNKNOWN');
  if(row.environment==='shopify_live'&&refunded! > 0){
    // Total order refunds can include adjustments or shipping. A live member
    // contribution is credited only when each refund is a complete, successful
    // transaction allocated to this one exact product line.
    const refunds=order.refunds;
    if(!refunds?.length||refunds.some(r=>r.refundLineItems?.pageInfo?.hasNextPage||r.refundShippingLines?.pageInfo?.hasNextPage||r.orderAdjustments?.pageInfo?.hasNextPage||r.transactions?.pageInfo?.hasNextPage||r.refundShippingLines?.nodes?.length||r.orderAdjustments?.nodes?.length))return invalid('CONTRIBUTION_REFUND_EVIDENCE_INCOMPLETE');
    let allocated=0,allocatedTax=0,successful=0;
    for(const refund of refunds){
      if(!refund.refundLineItems?.nodes?.length||!refund.transactions?.nodes?.length)return invalid('CONTRIBUTION_REFUND_EVIDENCE_INCOMPLETE');
      for(const line of refund.refundLineItems.nodes){
        if(line.lineItem?.id!==lines[0].id||line.quantity!==1)return invalid('CONTRIBUTION_REFUND_LINE_MISMATCH');
        const principal=money(line.subtotalSet?.shopMoney),lineTax=money(line.totalTaxSet?.shopMoney);
        if(principal===null||lineTax===null)return invalid('CONTRIBUTION_REFUND_CURRENCY_MISMATCH');
        allocated+=principal;allocatedTax+=lineTax;
      }
      for(const transaction of refund.transactions.nodes){
        if(transaction.kind!=='REFUND'||transaction.status!=='SUCCESS'||transaction.test!==false||transaction.manualPaymentGateway!==false||!Number.isFinite(Date.parse(transaction.processedAt||transaction.createdAt||'')))return invalid('CONTRIBUTION_REFUND_TRANSACTION_UNVERIFIED');
        const value=money(transaction.amountSet?.shopMoney);if(value===null)return invalid('CONTRIBUTION_REFUND_CURRENCY_MISMATCH');
        successful+=value;
      }
    }
    if(allocated!==refundedSubtotal||allocatedTax!==refundedTax||successful!==refunded)return invalid('CONTRIBUTION_REFUND_ALLOCATION_UNKNOWN');
  }
  const kind=refunded>0?'refund_verified':'capture_verified';
  const sourceKey=`${row.environment}:${shopDomain()}:${order.id}:${kind}:${refundedSubtotal}:${refundedTax}`;
  const economicTransactions=kind==='refund_verified'?order.refunds?.flatMap(r=>r.transactions?.nodes||[])||[]:captures;
  const economicTime=Math.max(...economicTransactions.map(t=>Date.parse(t.processedAt||t.createdAt||'')));
  const occurredAt=Number.isFinite(economicTime)?new Date(economicTime).toISOString():new Date().toISOString();
  const settledStatus=tx(sql=>{
    const latest=sql.query('SELECT * FROM member_contribution_checkouts WHERE id=?1',[row.id]).rows[0];
    if(latest.status==='disputed'||latest.status==='needs_review')return latest.status;
    if(latest.shopify_order_id&&latest.shopify_order_id!==order.id)throw new HttpError(409,'CONTRIBUTION_ORDER_CONFLICT');
    if(refundedSubtotal<latest.refunded_subtotal_minor||refundedTax<latest.refunded_tax_minor)throw new HttpError(409,'CONTRIBUTION_REFUND_REGRESSION');
    const nextStatus=latest.status==='refunded'?'refunded':refunded>0?'refunded':'captured';
    sql.query("UPDATE member_contribution_checkouts SET shopify_order_id=?2,status=?3,refunded_subtotal_minor=?4,refunded_tax_minor=?5,tax_minor=?6,card_capture_verified=?7,captured_at=?8,capture_verified_at=CASE WHEN ?7=1 THEN COALESCE(capture_verified_at,?9) ELSE NULL END,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id,order.id,nextStatus,refundedSubtotal,refundedTax,tax,cardCaptureVerified?1:0,capturedAt,new Date().toISOString()]);
    if(nextStatus!=='refunded'||kind==='refund_verified')event(sql,latest,kind,order.id,refundedSubtotal,refundedTax,tax!,sourceKey,occurredAt);
    // Separate event namespace preserves immutable legacy capture hashes used by
    // treasury attestations while replaying the Shopify card proof durably.
    if(row.environment==='shopify_live'&&capturedAt)event(sql,latest,'card_evidence_verified',order.id,refundedSubtotal,refundedTax,tax!,
      `${row.environment}:${shopDomain()}:${order.id}:card_evidence_verified:${refundedSubtotal}:${refundedTax}:${cardCaptureVerified}:${capturedAt}`,capturedAt,
      {verified:cardCaptureVerified,capturedAt});
    return nextStatus;
  });
  return {id:row.id,status:settledStatus};
}
export async function reconcileOnePendingContribution():Promise<boolean>{
  // A lost response during draft creation is an unknown economic outcome, not
  // permission to create a second invoice. Keep its authorization reserved.
  const stale=db().query("UPDATE member_contribution_checkouts SET status='needs_review',error_code='DRAFT_PREPARATION_STALE',updated_at=CURRENT_TIMESTAMP WHERE status='creating' AND created_at<datetime(CURRENT_TIMESTAMP,'-15 minutes') RETURNING id").rows;
  const row=db().query("SELECT id FROM member_contribution_checkouts WHERE status IN ('pending','captured','refunded') AND shopify_draft_id IS NOT NULL AND next_attempt_at<=CURRENT_TIMESTAMP ORDER BY next_attempt_at LIMIT 1").rows[0];
  if(!row)return stale.length>0;
  db().query("UPDATE member_contribution_checkouts SET next_attempt_at=datetime(CURRENT_TIMESTAMP,'+5 minutes') WHERE id=?1",[row.id]);
  try{await reconcileContributionCheckout(row.id)}catch{/* Durable status/next worker tick handles transient failures. */}
  return true;
}
export async function deliverOneContributionEvent():Promise<boolean>{
  const endpoint=process.env.PARTICIPATION_BILLING_EVENTS_URL,key=process.env.PARTICIPATION_BILLING_WRITE_KEY;
  if(!endpoint||!key)return false;
  let target:URL;try{target=new URL(endpoint)}catch{return false}
  if(target.protocol!=='https:'&&!(process.env.NODE_ENV!=='production'&&target.hostname==='localhost'))return false;
  const row=tx(sql=>{
    // An abandoned claim is recoverable; the HTTP timeout is eight seconds.
    sql.query("UPDATE member_contribution_outbox SET status='pending',claimed_at=NULL WHERE status='processing' AND claimed_at<datetime(CURRENT_TIMESTAMP,'-2 minutes')");
    return sql.query("UPDATE member_contribution_outbox SET status='processing',claimed_at=CURRENT_TIMESTAMP,attempts=attempts+1 WHERE id=(SELECT id FROM member_contribution_outbox WHERE status='pending' AND next_attempt_at<=CURRENT_TIMESTAMP ORDER BY created_at,rowid LIMIT 1) RETURNING *").rows[0];
  });
  if(!row)return false;
  let response:Response|undefined;
  try{response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify(row.payload),cache:'no-store',signal:AbortSignal.timeout(8000)});}catch{}
  if(response?.ok)db().query("UPDATE member_contribution_outbox SET status='delivered',claimed_at=NULL,delivered_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='processing' AND claimed_at=?2",[row.id,row.claimed_at]);
  else {
    const transient=!response||response.status===429||response.status>=500;
    const delay=Math.min(3600,60*2**Math.min(Math.max(row.attempts-1,0),6));
    db().query("UPDATE member_contribution_outbox SET status=?2,claimed_at=NULL,next_attempt_at=datetime(CURRENT_TIMESTAMP,?3),last_error=?4 WHERE id=?1 AND status='processing' AND claimed_at=?5",[row.id,transient?'pending':'needs_review',`+${delay} seconds`,response?`HTTP_${response.status}`:'DELIVERY_UNAVAILABLE',row.claimed_at]);
  }
  return true;
}
