import {sendTransactionalEmail} from './transactional-email';
import { queuePaidCollectible } from './collectibles';
import { fieldGuideProduct,dunePassProduct } from './pricing';
import {COOKIEJAR_SUPPORTER_ID,COOKIEJAR_SHOPIFY_PRODUCT_ID,cookiejarProduct,cookiejarReturnUrl,cookiejarVariantId} from './cookiejar-supporter';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { db, tx, type Sql } from './db';
import { paidCheckoutReadiness,dunePaidReadiness,cookiejarPaidReadiness, physicalCheckoutReadiness, physicalCheckoutEvidence, physicalCheckoutMode, type PhysicalCheckoutMode } from './config';
import { assertBoundProductCurrent } from './creator';
import { currentAsset, FIELD_GUIDE_ID } from './pricing';
import {DUNE_PASS_ID,DUNE_CAPABILITY,activeDuneAccess,duneEnvironment,dunePassEnabled,duneReturnUrl,requirePortalBuyer} from './access-entitlements';
import { shopifyProduct } from './shopify';
import { requireCurrentPhysicalPrice } from './physical-price';
import { createPaidDraft, readDraftStatus, shopDomain, verifyDigitalVariant, verifyCookiejarVariant, verifyPhysicalVariant, verifyRecoverableDraft, type DraftStatus } from './shopify-admin';
import { type Actor, hash, HttpError, id, token } from './security';
import {contributionCheckoutByWebhook,reconcileContributionCheckout} from './member-contributions';

const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const money=(value:{amount:string;currencyCode:string}|undefined):number|null=>{
  if(!value||value.currencyCode!=='USD'||!/^\d+(\.\d{1,2})?$/.test(value.amount))return null;
  const n=Math.round(Number(value.amount)*100);return Number.isSafeInteger(n)?n:null;
};
function event(sql:Sql,checkoutId:string,sourceKey:string,kind:string,amountMinor:number,source:string,evidence:Record<string,unknown>={}){
  sql.query("INSERT INTO commerce_financial_events(id,source_key,checkout_id,kind,amount_minor,currency,source,evidence) VALUES(?1,?2,?3,?4,?5,'USD',?6,?7) ON CONFLICT(source_key) DO NOTHING",[id('fin'),sourceKey,checkoutId,kind,amountMinor,source,evidence]);
}
function physicalRefunds(order:NonNullable<DraftStatus['order']>,lineId:string,expectedTotal:number){
  if(!Array.isArray(order.refunds))throw new HttpError(409,'REFUNDS_INCOMPLETE');
  const seen=new Set<string>();let sum=0;
  const rows:{id:string;product:number;shipping:number;tax:number;total:number}[]=[];
  for(const refund of order.refunds){
    if(!/^gid:\/\/shopify\/Refund\/[1-9]\d*$/.test(refund.id)||seen.has(refund.id)||!refund.refundLineItems||!refund.refundShippingLines||!refund.orderAdjustments||!refund.transactions)throw new HttpError(409,'REFUNDS_INCOMPLETE');
    seen.add(refund.id);
    const connections=[refund.refundLineItems,refund.refundShippingLines,refund.orderAdjustments,refund.transactions];
    if(connections.some(c=>c.pageInfo?.hasNextPage||!Array.isArray(c.nodes)||c.nodes.length>20))throw new HttpError(409,'REFUNDS_INCOMPLETE');
    if(refund.orderAdjustments.nodes.some(x=>money(x.amountSet?.shopMoney)!==0))throw new HttpError(409,'REFUND_ADJUSTMENT_NEEDS_REVIEW');
    let product=0,shipping=0,tax=0;
    for(const item of refund.refundLineItems.nodes){
      const amount=money(item.subtotalSet?.shopMoney),itemTax=money(item.totalTaxSet?.shopMoney);
      if(item.lineItem?.id!==lineId||item.quantity!==1||amount===null||itemTax===null)throw new HttpError(409,'REFUND_ALLOCATION_NEEDS_REVIEW');
      product+=amount;tax+=itemTax;
    }
    for(const item of refund.refundShippingLines.nodes){const amount=money(item.subtotalAmountSet?.shopMoney),itemTax=money(item.taxAmountSet?.shopMoney);if(amount===null||itemTax===null)throw new HttpError(409,'REFUND_ALLOCATION_NEEDS_REVIEW');shipping+=amount;tax+=itemTax;}
    const cash=refund.transactions.nodes.filter(t=>t.status==='SUCCESS'&&t.kind==='REFUND'&&!['manual','custom'].includes(t.gateway?.toLowerCase())).reduce((n,t)=>n+(money(t.amountSet?.shopMoney)??NaN),0);
    const total=product+shipping+tax;
    if(!Number.isSafeInteger(cash)||cash!==total||total<=0)throw new HttpError(409,'REFUND_CASH_MISMATCH');
    sum+=total;rows.push({id:refund.id,product,shipping,tax,total});
  }
  if(sum!==expectedTotal)throw new HttpError(409,'REFUND_TOTAL_MISMATCH');
  return rows;
}
function accessLink(raw:string){const origin=process.env.APP_ORIGIN;if(!origin||!origin.startsWith('https://')&&process.env.NODE_ENV==='production')throw new HttpError(503,'INVALID_APP_ORIGIN');return `${origin}/purchase-claim?token=${encodeURIComponent(raw)}`;}
function queueReceipt(sql:Sql,checkout:{id:string;email:string}){
  const raw=token();
  sql.query("INSERT INTO purchase_claims(token_hash,checkout_id,expires_at) VALUES(?1,?2,datetime(CURRENT_TIMESTAMP,'+1 day'))",[hash(raw),checkout.id]);
  sql.query('INSERT INTO outbox(id,kind,payload) VALUES(?1,?2,?3)',[id('out'),'paid_pdf_receipt',{checkoutId:checkout.id,email:checkout.email,url:accessLink(raw)}]);
}
export async function beginPaidCheckout(a:Actor,quoteId:string,email:string){return beginCheckout(a,quoteId,email,false)}
export async function beginPhysicalCheckout(a:Actor,quoteId:string,email:string){return beginCheckout(a,quoteId,email,true)}
export async function beginPhysicalTestCheckout(a:Actor,quoteId:string,email:string){
  const row=db().query('SELECT snapshot FROM price_quotes WHERE id=?1',[quoteId]).rows[0];
  if(row?.snapshot?.checkoutMode!=='shopify_test')throw new HttpError(404,'QUOTE_NOT_FOUND');
  return beginCheckout(a,quoteId,email,true);
}
async function beginCheckout(a:Actor,quoteId:string,email:string,physical:boolean){
  if(a.kind==='agent')throw new HttpError(403,'BROWSER_CHECKOUT_REQUIRED');
  if(!emailPattern.test(email)||email.length>254)throw new HttpError(422,'INVALID_EMAIL');
  const userId=a.kind==='user'?a.userId:null;
  const initial=db().query("SELECT * FROM price_quotes WHERE id=?1 AND actor_key=?2 AND expires_at>CURRENT_TIMESTAMP",[quoteId,a.key]).rows[0];
  if(!initial)throw new HttpError(404,'QUOTE_NOT_FOUND');
  const dune=!physical&&initial.product_id===DUNE_PASS_ID;
  const cookiejar=!physical&&initial.product_id===COOKIEJAR_SUPPORTER_ID;
  const physicalMode=physical?initial.snapshot?.checkoutMode as PhysicalCheckoutMode:null;
  const reasons=physical?(physicalMode!==physicalCheckoutMode()?['PHYSICAL_CHECKOUT_MODE_MISMATCH']:physicalCheckoutReadiness(initial.product_id,physicalMode)):dune?dunePaidReadiness():cookiejar?cookiejarPaidReadiness():paidCheckoutReadiness();if(reasons.length)throw new HttpError(503,reasons[0]);
  if(dune){const duneUser=requirePortalBuyer(a);if(initial.user_id!==duneUser||initial.snapshot?.environment!==duneEnvironment()||activeDuneAccess(duneUser))throw new HttpError(409,'DUNE_ACCESS_ALREADY_UNLOCKED');}
  let physicalSnapshot:Record<string,unknown>={};
  if(physical){
    if(initial.status!==(physicalMode==='live'?'ready_physical_live':'ready_physical_test')||!['shopify_test','live'].includes(physicalMode!))throw new HttpError(404,'QUOTE_NOT_FOUND');
    const gate=physicalCheckoutReadiness(initial.product_id,physicalMode!);if(gate.length)throw new HttpError(503,gate[0]);
    const evidence=physicalCheckoutEvidence(initial.product_id,physicalMode!)!;
    if(initial.snapshot.provider!==evidence.provider||initial.snapshot.shippingReference!==evidence.shippingReference||physicalMode==='shopify_test'&&initial.snapshot.holdReference!==('holdReference'in evidence?evidence.holdReference:null))throw new HttpError(409,'PROVIDER_ROUTE_CHANGED');
    const product=await shopifyProduct(initial.product_id);
    await assertBoundProductCurrent(product.id);
    const variant=product.body.variants.find(v=>v.id===initial.variant_id);
    if(product.body.type!=='physical'||!variant?.available||variant.currency!=='USD'||variant.priceMinor!==initial.base_minor)throw new HttpError(409,'PHYSICAL_CATALOG_CHANGED');
    await verifyPhysicalVariant(variant.id,product.id,variant.priceMinor);
    const price=requireCurrentPhysicalPrice(a,product.id,variant.id,variant.priceMinor,physicalMode!,{finalMinor:initial.final_minor,discountBps:initial.discount_bps,costFingerprint:initial.snapshot.costFingerprint});
    physicalSnapshot={...initial.snapshot,productTitle:product.body.title,variantTitle:variant.title,image:variant.image?.url||product.body.image,imageFallback:product.body.image,retailMinor:variant.priceMinor,discountMinor:price.discountMinor};
  }
  if(!physical){const product=dune?dunePassProduct():cookiejar?cookiejarProduct():fieldGuideProduct();physicalSnapshot={productTitle:product.body.title,variantTitle:dune?'Campaign pass':cookiejar?'Supporter pass':'PDF',image:product.body.image,...(dune?{environment:duneEnvironment(),deliveryKind:'entitlement',capability:DUNE_CAPABILITY}:cookiejar?{environment:process.env.COMMERCE_CHECKOUT_MODE==='live'?'live':'test',deliveryKind:'supporter_receipt',returnUrl:cookiejarReturnUrl()}:{})};}
  const outcome=tx(sql=>{
    const q=sql.query("SELECT * FROM price_quotes WHERE id=?1 AND actor_key=?2 AND status=?3 AND expires_at>CURRENT_TIMESTAMP",[quoteId,a.key,physical?(physicalMode==='live'?'ready_physical_live':'ready_physical_test'):'ready_paid']).rows[0];
    if(!q||(!physical&&q.product_id!==(dune?DUNE_PASS_ID:cookiejar?COOKIEJAR_SUPPORTER_ID:FIELD_GUIDE_ID))||!q.final_minor||q.currency!=='USD')throw new HttpError(404,'QUOTE_NOT_FOUND');
    if(dune&&(q.user_id!==userId||q.snapshot?.environment!==duneEnvironment()||!dunePassEnabled()))throw new HttpError(404,'QUOTE_NOT_FOUND');
    if(cookiejar&&(q.snapshot?.deliveryKind!=='supporter_receipt'||q.snapshot?.checkoutMode!==process.env.COMMERCE_CHECKOUT_MODE))throw new HttpError(409,'COOKIEJAR_CHECKOUT_MODE_CHANGED');
    const asset=physical||dune||cookiejar?null:currentAsset();
    if(!physical&&!dune&&!cookiejar&&q.snapshot.assetSha256!==asset?.sha256)throw new HttpError(409,'DIGITAL_ASSET_VERSION_CHANGED');
    const prior=sql.query('SELECT * FROM checkout_attempts WHERE quote_id=?1',[quoteId]).rows[0];
    if(prior){if(prior.email.toLowerCase()!==email.toLowerCase())throw new HttpError(409,'QUOTE_ALREADY_CHECKED_OUT');return {checkout:prior,created:false};}
    const checkoutId=id('chk');
    sql.query("INSERT INTO checkout_attempts(id,quote_id,actor_key,user_id,email,product_id,asset_sha256,variant_id,amount_minor,currency,product_kind,checkout_mode,product_snapshot,delivery_kind,entitlement_key) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,'USD',?10,?11,?12,?13,?14)",[checkoutId,quoteId,a.key,userId,email,q.product_id,asset?.sha256||(dune?'not-applicable:entitlement':cookiejar?'not-applicable:supporter':'not-applicable:physical'),physical?q.variant_id:dune?process.env.DUNE_RELAY_PASS_SHOPIFY_VARIANT_ID:cookiejar?cookiejarVariantId():process.env.FIELD_GUIDE_SHOPIFY_VARIANT_ID,q.final_minor,physical?'physical':'digital',process.env.COMMERCE_CHECKOUT_MODE,physicalSnapshot,dune||cookiejar?'entitlement':'download',dune?DUNE_CAPABILITY:null]);
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,'checkout.prepare',checkoutId,{productKind:physical?'physical':'digital',assetSha256:asset?.sha256||null}]);
    return {checkout:sql.query('SELECT * FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0],created:true};
  });
  const {checkout,created}=outcome;
  if(checkout.status==='pending'&&checkout.invoice_url)return {id:checkout.id,status:'pending',checkoutUrl:checkout.invoice_url};
  if(!created||checkout.status!=='creating'||checkout.shopify_draft_id)throw new HttpError(409,'CHECKOUT_REVIEW_REQUIRED');
  try{if(physical){await assertBoundProductCurrent(checkout.product_id);requireCurrentPhysicalPrice(a,checkout.product_id,checkout.variant_id,checkout.product_snapshot.retailMinor,physicalMode!,{finalMinor:checkout.amount_minor,discountBps:initial.discount_bps,costFingerprint:checkout.product_snapshot.costFingerprint});await verifyPhysicalVariant(checkout.variant_id,checkout.product_id,checkout.product_snapshot.retailMinor);}else if(cookiejar)await verifyCookiejarVariant(checkout.variant_id,COOKIEJAR_SHOPIFY_PRODUCT_ID);else await verifyDigitalVariant(checkout.variant_id);}catch(e){db().query("UPDATE checkout_attempts SET status='needs_review',error_code=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkout.id,e instanceof HttpError?e.code:'SHOPIFY_ADMIN_UNAVAILABLE']);throw e;}
  // A second request during a lost Shopify response must never create a second payable draft.
  let draft:{id:string;invoiceUrl:string};
  try{draft=await createPaidDraft({checkoutId:checkout.id,variantId:checkout.variant_id,amountMinor:checkout.amount_minor,email:checkout.email,physical,baseMinor:physical?checkout.product_snapshot.retailMinor:undefined,discountMinor:physical?checkout.product_snapshot.discountMinor:undefined});}
  catch(e){db().query("UPDATE checkout_attempts SET status='needs_review',error_code=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkout.id,'DRAFT_CREATE_OUTCOME_UNKNOWN']);throw e;}
  // Persist the Shopify ID before readback. A mismatch remains recoverable as
  // this one draft; never create a second payable invoice for the same quote.
  if(physical){
    db().query("UPDATE checkout_attempts SET shopify_draft_id=?2,status='needs_review',error_code='DRAFT_READBACK_PENDING',updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkout.id,draft.id]);
    try{await verifyRecoverableDraft(draft.id,{checkoutId:checkout.id,email:checkout.email,variantId:checkout.variant_id,amountMinor:checkout.amount_minor,physical:true,baseMinor:checkout.product_snapshot.retailMinor,discountMinor:checkout.product_snapshot.discountMinor});}
    catch(e){db().query("UPDATE checkout_attempts SET error_code=?2 WHERE id=?1",[checkout.id,e instanceof HttpError?e.code:'DRAFT_READBACK_FAILED']);throw e;}
  }
  db().query("UPDATE checkout_attempts SET shopify_draft_id=?2,invoice_url=?3,status='pending',error_code=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status IN ('creating','needs_review') AND (shopify_draft_id IS NULL OR shopify_draft_id=?2)",[checkout.id,draft.id,draft.invoiceUrl]);
  return {id:checkout.id,status:'pending',checkoutUrl:draft.invoiceUrl};
}

export function checkoutStatus(a:Actor,checkoutId:string){
  const row=db().query('SELECT id,actor_key,user_id,status,amount_minor,currency,created_at,product_kind,checkout_mode,shipping_minor,tax_minor,refunded_minor,refunded_shipping_minor,fulfillment_status,supplier_status,shopify_cancelled_at FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0];
  if(!row||a.kind==='agent'||!(a.kind==='user'&&row.user_id===a.userId)&&row.actor_key!==a.key)throw new HttpError(404,'NOT_FOUND');
  return {id:row.id,status:row.status,amountMinor:row.amount_minor,currency:row.currency,createdAt:row.created_at,productKind:row.product_kind,checkoutMode:row.checkout_mode,shippingMinor:row.shipping_minor,taxMinor:row.tax_minor,refundedMinor:row.refunded_minor,refundedShippingMinor:row.refunded_shipping_minor,fulfillmentStatus:row.fulfillment_status,supplierStatus:row.supplier_status,cancelledAt:row.shopify_cancelled_at};
}
async function assertPhysicalRecoveryReady(row:any):Promise<void>{
  const product=await shopifyProduct(row.product_id);
  const variant=product.body.variants.find(v=>v.id===row.variant_id);
  const retail=row.product_snapshot?.retailMinor??row.amount_minor;
  if(product.body.type!=='physical'||!variant?.available||variant.currency!=='USD'||variant.priceMinor!==retail)throw new HttpError(409,'PHYSICAL_CATALOG_CHANGED');
  await verifyPhysicalVariant(row.variant_id,row.product_id,retail);
  // Existing full-retail drafts predate verified cost snapshots and remain
  // recoverable after exact Shopify readback. New drafts require current proof.
  if(!row.product_snapshot?.discountMinor&&retail===row.amount_minor){
    return;
  }
  const userId=row.user_id as string|null;
  const authenticated=!!userId&&db().query('SELECT 1 FROM sessions WHERE user_id=?1 AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP AND portal_authenticated_until>CURRENT_TIMESTAMP LIMIT 1',[userId]).rowCount>0;
  const member=authenticated&&db().query('SELECT 1 FROM sessions WHERE user_id=?1 AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP AND portal_authenticated_until>CURRENT_TIMESTAMP AND portal_member_until>CURRENT_TIMESTAMP LIMIT 1',[userId]).rowCount>0;
  const buyer:Actor=userId?{kind:'user',key:row.actor_key,userId,roles:[],scopes:[],portalAuthenticated:authenticated,portalMember:member}:{kind:'guest',key:row.actor_key,roles:[],scopes:[]};
  requireCurrentPhysicalPrice(buyer,row.product_id,row.variant_id,retail,row.checkout_mode,{finalMinor:row.amount_minor,discountBps:row.product_snapshot.discountBps??(row.product_snapshot.tier==='member'?2500:row.product_snapshot.tier==='portal'?250:0),costFingerprint:row.product_snapshot.costFingerprint});
}
export async function recoverCheckout(a:Actor,checkoutId:string,input:{action:'retry_predraft'|'bind_draft';draftId?:string}){
  if(a.kind!=='user'||!a.roles.includes('finance_preparer'))throw new HttpError(403,'FINANCE_ROLE_REQUIRED');
  const row=db().query('SELECT * FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0];
  if(row?.product_kind==='physical'){await assertBoundProductCurrent(row.product_id);if(row.checkout_mode!==physicalCheckoutMode())throw new HttpError(409,'PHYSICAL_CHECKOUT_MODE_MISMATCH');const reasons=physicalCheckoutReadiness(row.product_id,row.checkout_mode);if(reasons.length)throw new HttpError(503,reasons[0]);const evidence=physicalCheckoutEvidence(row.product_id,row.checkout_mode);if(!evidence||row.product_snapshot?.provider!==evidence.provider||row.product_snapshot?.shippingReference!==evidence.shippingReference||row.checkout_mode==='shopify_test'&&row.product_snapshot?.holdReference!==('holdReference'in evidence?evidence.holdReference:null))throw new HttpError(409,'PROVIDER_ROUTE_CHANGED');}
  if(row?.shopify_draft_id&&(input.action==='retry_predraft'||input.action==='bind_draft'&&input.draftId===row.shopify_draft_id)){
    if(row.product_kind==='physical'&&['pending','needs_review'].includes(row.status))await assertPhysicalRecoveryReady(row);
    if(row.status==='pending'&&!row.invoice_url)return await reconcileCheckout(checkoutId);
    if(['pending','paid','refunded'].includes(row.status))return {id:checkoutId,status:row.status,...(row.invoice_url?{checkoutUrl:row.invoice_url}:{})};
    if(row.status==='needs_review'&&row.product_kind==='physical'&&input.action==='bind_draft'&&input.draftId===row.shopify_draft_id){
      const verified=await verifyRecoverableDraft(row.shopify_draft_id,{checkoutId,email:row.email,variantId:row.variant_id,amountMinor:row.amount_minor,physical:true,baseMinor:row.product_snapshot.retailMinor??row.amount_minor,discountMinor:row.product_snapshot.discountMinor??0});
      db().query("UPDATE checkout_attempts SET invoice_url=?2,status='pending',error_code=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[checkoutId,verified.invoiceUrl]);
      return verified.status==='COMPLETED'?await reconcileCheckout(checkoutId):{id:checkoutId,status:'pending',checkoutUrl:verified.invoiceUrl!};
    }
  }
  if(!row||row.status!=='needs_review'||row.shopify_draft_id)throw new HttpError(409,'CHECKOUT_NOT_RECOVERABLE');
  if(input.action==='retry_predraft'){
    if(!['DIGITAL_VARIANT_NOT_VERIFIED','PHYSICAL_VARIANT_NOT_VERIFIED','SHOPIFY_ADMIN_UNAVAILABLE','SHOPIFY_ADMIN_AUTH_FAILED','SHOPIFY_ADMIN_INVALID_RESPONSE'].includes(row.error_code))throw new HttpError(409,'DRAFT_CREATION_MAY_HAVE_SUCCEEDED');
    if(row.product_kind==='physical')throw new HttpError(409,'NEW_PHYSICAL_QUOTE_REQUIRED');
    else if(row.product_id===COOKIEJAR_SUPPORTER_ID)await verifyCookiejarVariant(row.variant_id,COOKIEJAR_SHOPIFY_PRODUCT_ID);
    else await verifyDigitalVariant(row.variant_id);
    const claimed=tx(sql=>{
      const changed=sql.query("UPDATE checkout_attempts SET status='creating',error_code=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='needs_review' AND shopify_draft_id IS NULL",[checkoutId]);
      if(!changed.rowCount)throw new HttpError(409,'CHECKOUT_NOT_RECOVERABLE');
      sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id) VALUES(?1,?2,?3,?4)',[id('evt'),a.key,'checkout.retry_predraft',checkoutId]);
      return true;
    });
    if(!claimed)throw new HttpError(409,'CHECKOUT_NOT_RECOVERABLE');
    let draft:{id:string;invoiceUrl:string};
    try{draft=await createPaidDraft({checkoutId:row.id,variantId:row.variant_id,amountMinor:row.amount_minor,email:row.email,physical:false});}
    catch(e){db().query("UPDATE checkout_attempts SET status='needs_review',error_code=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkoutId,'DRAFT_CREATE_OUTCOME_UNKNOWN']);throw e;}
    db().query("UPDATE checkout_attempts SET shopify_draft_id=?2,invoice_url=?3,status='pending',updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='creating'",[checkoutId,draft.id,draft.invoiceUrl]);
    return {id:checkoutId,status:'pending',checkoutUrl:draft.invoiceUrl};
  }
  if(input.action==='bind_draft'&&typeof input.draftId==='string'){
    if(row.product_kind==='physical')await assertPhysicalRecoveryReady(row);
    const draft=await verifyRecoverableDraft(input.draftId,{checkoutId,email:row.email,variantId:row.variant_id,amountMinor:row.amount_minor,physical:row.product_kind==='physical',baseMinor:row.product_kind==='physical'?(row.product_snapshot.retailMinor??row.amount_minor):undefined,discountMinor:row.product_kind==='physical'?(row.product_snapshot.discountMinor??0):undefined});
    tx(sql=>{
      const changed=sql.query("UPDATE checkout_attempts SET shopify_draft_id=?2,invoice_url=?3,status='pending',error_code=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='needs_review' AND shopify_draft_id IS NULL",[checkoutId,input.draftId,draft.invoiceUrl]);
      if(!changed.rowCount)throw new HttpError(409,'CHECKOUT_NOT_RECOVERABLE');
      sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,'checkout.bind_draft',checkoutId,{draftId:input.draftId,status:draft.status}]);
    });
    if(draft.status==='COMPLETED')return await reconcileCheckout(checkoutId);
    return {id:checkoutId,status:'pending',checkoutUrl:draft.invoiceUrl!};
  }
  throw new HttpError(422,'INVALID_RECOVERY_ACTION');
}

export function acceptWebhook(headers:Headers,raw:Buffer){
  if(raw.length>2_000_000)throw new HttpError(413,'WEBHOOK_TOO_LARGE');
  const secret=process.env.SHOPIFY_WEBHOOK_SECRET;
  if(!secret)throw new HttpError(503,'SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  const signature=headers.get('x-shopify-hmac-sha256')||'';
  const expected=createHmac('sha256',secret).update(raw).digest();
  let actual:Buffer;try{actual=Buffer.from(signature,'base64')}catch{throw new HttpError(401,'INVALID_WEBHOOK_SIGNATURE')}
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new HttpError(401,'INVALID_WEBHOOK_SIGNATURE');
  const shop=headers.get('x-shopify-shop-domain')?.toLowerCase();
  if(shop!==shopDomain())throw new HttpError(403,'WRONG_SHOP');
  const topic=headers.get('x-shopify-topic')||'';
  if(!['orders/paid','orders/updated','refunds/create'].includes(topic))throw new HttpError(422,'UNSUPPORTED_WEBHOOK');
  const deliveryId=headers.get('x-shopify-webhook-id')||'';
  if(!/^[0-9a-f-]{20,64}$/i.test(deliveryId))throw new HttpError(422,'INVALID_WEBHOOK_ID');
  let payload:unknown;try{payload=JSON.parse(raw.toString('utf8'))}catch{throw new HttpError(400,'INVALID_WEBHOOK_JSON')}
  const out=tx(sql=>sql.query("INSERT INTO shopify_webhook_inbox(delivery_id,event_id,topic,shop_domain,payload) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(delivery_id) DO NOTHING",[deliveryId,headers.get('x-shopify-event-id'),topic,shop,payload]));
  return {received:true,duplicate:out.rowCount===0};
}

function matchedCheckoutId(payload:any):string|null{
  const attributes=payload?.note_attributes;
  const value=Array.isArray(attributes)?attributes.find((item:any)=>item?.name==='rg_commerce_checkout_id')?.value:null;
  if(typeof value==='string'&&/^chk_[0-9a-f-]{36}$/i.test(value))return value;
  // Refund webhooks normally identify the order, not its draft custom attributes.
  const orderId=payload?.order_id??payload?.id;
  if(typeof orderId!=='number'&&typeof orderId!=='string')return null;
  const numeric=String(orderId);
  if(!/^[1-9][0-9]{0,19}$/.test(numeric))return null;
  return db().query('SELECT id FROM checkout_attempts WHERE shopify_order_id=?1',[`gid://shopify/Order/${numeric}`]).rows[0]?.id||null;
}
export async function processWebhookInbox():Promise<boolean>{
  db().query("UPDATE shopify_webhook_inbox SET status='pending',claimed_at=NULL WHERE status='processing' AND claimed_at<datetime(CURRENT_TIMESTAMP,'-2 minutes')");
  const row=db().query("UPDATE shopify_webhook_inbox SET status='processing',claimed_at=CURRENT_TIMESTAMP,attempts=attempts+1 WHERE delivery_id=(SELECT delivery_id FROM shopify_webhook_inbox WHERE status='pending' AND next_attempt_at<=CURRENT_TIMESTAMP ORDER BY received_at LIMIT 1) RETURNING *").rows[0];
  if(!row)return false;
  const checkoutId=matchedCheckoutId(row.payload);
  const contributionId=contributionCheckoutByWebhook(row.payload);
  // Other Shopify products share this shop. The periodic Admin readback covers
  // out-of-order refunds before an order has been bound to our checkout.
  if(!checkoutId&&!contributionId){db().query("UPDATE shopify_webhook_inbox SET status='ignored',error_code='UNMATCHED_ORDER',processed_at=CURRENT_TIMESTAMP WHERE delivery_id=?1",[row.delivery_id]);return true;}
  try{if(contributionId)await reconcileContributionCheckout(contributionId);else await reconcileCheckout(checkoutId!);
    db().query("UPDATE shopify_webhook_inbox SET status='processed',processed_at=CURRENT_TIMESTAMP WHERE delivery_id=?1",[row.delivery_id]);
  }catch(e){
    const code=e instanceof HttpError?e.code:'RECONCILE_FAILED';
    const transient=['SHOPIFY_ADMIN_UNAVAILABLE','SHOPIFY_ADMIN_AUTH_FAILED','SHOPIFY_ADMIN_INVALID_RESPONSE','SHOPIFY_DRAFT_NOT_FOUND','RECONCILE_FAILED'].includes(code);
    const retry=transient&&row.attempts<8;
    const delay=Math.min(300,2**Math.min(row.attempts,8));
    db().query("UPDATE shopify_webhook_inbox SET status=?2,error_code=?3,claimed_at=NULL,next_attempt_at=datetime(CURRENT_TIMESTAMP,?4) WHERE delivery_id=?1",[row.delivery_id,retry?'pending':'needs_review',code,`+${delay} seconds`]);
  }
  return true;
}

export function replayWebhook(a:Actor,deliveryId:string){
  if(a.kind!=='user'||!a.roles.includes('finance_preparer'))throw new HttpError(403,'FINANCE_ROLE_REQUIRED');
  return tx(sql=>{
    const row=sql.query("UPDATE shopify_webhook_inbox SET status='pending',attempts=0,next_attempt_at=CURRENT_TIMESTAMP,error_code=NULL,claimed_at=NULL WHERE delivery_id=?1 AND status='needs_review' RETURNING delivery_id",[deliveryId]).rows[0];
    if(!row)throw new HttpError(409,'WEBHOOK_NOT_REPLAYABLE');
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id) VALUES(?1,?2,?3,?4)',[id('evt'),a.key,'webhook.replay',deliveryId]);
    return {deliveryId,status:'pending'};
  });
}

export async function reconcileCheckout(checkoutId:string):Promise<{id:string;status:string}>{
  const attempt=db().query('SELECT * FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0];
  if(!attempt?.shopify_draft_id)throw new HttpError(404,'CHECKOUT_NOT_FOUND');
  const draft:DraftStatus=await readDraftStatus(attempt.shopify_draft_id);
  const order=draft.order;
  if(!order)return {id:checkoutId,status:attempt.status};
  const received=money(order.totalReceivedSet?.shopMoney);
  const refunded=money(order.totalRefundedSet?.shopMoney);
  const tax=money(order.totalTaxSet?.shopMoney);
  const currentTax=money(order.currentTotalTaxSet?.shopMoney);
  const subtotal=money(order.subtotalPriceSet?.shopMoney);
  const lines=order.lineItems?.nodes;
  const physical=attempt.product_kind==='physical';
  const cookiejar=!physical&&attempt.product_id===COOKIEJAR_SUPPORTER_ID;
  const fail=(code:string,status=409):HttpError=>{
    if(physical)db().query("UPDATE checkout_attempts SET status='needs_review',error_code=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[checkoutId,code]);
    return new HttpError(status,code);
  };
  const retail=physical?(attempt.product_snapshot?.retailMinor??attempt.amount_minor):attempt.amount_minor;
  const expectedDiscount=physical?(attempt.product_snapshot?.discountMinor??0):0;
  if(lines?.length!==1||lines[0].variant?.id!==attempt.variant_id||lines[0].quantity!==1||lines[0].requiresShipping!==physical||money(lines[0].originalTotalSet?.shopMoney)!==retail||physical&&(retail-expectedDiscount!==attempt.amount_minor||expectedDiscount>0&&(!lines[0].discountedTotalSet||!lines[0].totalDiscountSet)||lines[0].discountedTotalSet&&money(lines[0].discountedTotalSet.shopMoney)!==attempt.amount_minor||lines[0].totalDiscountSet&&money(lines[0].totalDiscountSet.shopMoney)!==expectedDiscount))throw fail('ORDER_LINE_MISMATCH');
  if(!order.transactionsCount||order.transactionsCount.count!==order.transactions?.length||order.transactions.length>20)throw fail('TRANSACTIONS_INCOMPLETE');
  if(received===null||refunded===null||tax===null||currentTax===null||subtotal===null||typeof order.test!=='boolean'||!/^gid:\/\/shopify\/Order\/[1-9][0-9]{0,19}$/.test(order.id))throw fail('SHOPIFY_ORDER_INVALID',502);
  if(physical&&attempt.checkout_mode==='shopify_test'&&!order.test)throw fail('EXPECTED_TEST_ORDER');
  if(physical&&attempt.checkout_mode==='live'&&order.test)throw fail('UNEXPECTED_TEST_ORDER');
  if(physical&&!['shopify_test','live'].includes(attempt.checkout_mode))throw fail('CHECKOUT_MODE_UNKNOWN');
  if(!physical&&attempt.checkout_mode==='shopify_test'&&!order.test)throw fail('EXPECTED_TEST_ORDER');
  if(!physical&&attempt.checkout_mode==='live'&&order.test)throw fail('UNEXPECTED_TEST_ORDER');
  const shipping=physical?money(order.totalShippingPriceSet?.shopMoney):0;
  const discounts=physical?money(order.totalDiscountsSet?.shopMoney):0;
  const total=physical?money(order.totalPriceSet?.shopMoney):attempt.amount_minor+tax;
  if(physical&&(shipping===null||shipping<=0||discounts!==expectedDiscount||total===null||total!==attempt.amount_minor+shipping+tax))throw fail('PHYSICAL_TOTAL_MISMATCH');
  const status=order.displayFinancialStatus;
  let refundRows:ReturnType<typeof physicalRefunds>=[];
  if(physical){try{refundRows=physicalRefunds(order,lines[0].id||'',refunded);}catch(e){throw fail(e instanceof HttpError?e.code:'REFUND_ALLOCATION_NEEDS_REVIEW');}}
  if(physical&&order.fulfillments?.length&&order.fulfillments.length>=20)throw fail('FULFILLMENTS_INCOMPLETE');
  if(physical&&status==='REFUNDED'&&refunded!==total)throw fail('REFUND_TOTAL_MISMATCH');
  const capture=order.transactions?.filter(t=>t.status==='SUCCESS'&&['SALE','CAPTURE'].includes(t.kind)&&!['manual','custom'].includes(t.gateway?.toLowerCase())).reduce((n,t)=>n+(money(t.amountSet?.shopMoney)||0),0)||0;
  const paid=['PAID','PARTIALLY_REFUNDED','REFUNDED'].includes(status||'')&&capture>=total!&&received>=total!&&subtotal===attempt.amount_minor&&order.email?.toLowerCase()===attempt.email.toLowerCase();
  if(!paid){if(['PAID','PARTIALLY_REFUNDED','REFUNDED'].includes(status||''))throw fail('PAYMENT_NEEDS_REVIEW');if(physical&&order.cancelledAt){db().query("UPDATE checkout_attempts SET status='failed',fulfillment_status='cancelled',shopify_cancelled_at=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status IN ('creating','pending','needs_review')",[checkoutId,order.cancelledAt]);return {id:checkoutId,status:'failed'};}return {id:checkoutId,status:attempt.status};}
  const digitalTaxRefunded=tax-currentTax;
  const cookiejarProductRefunded=refunded-digitalTaxRefunded;
  if(cookiejar&&(attempt.delivery_kind!=='entitlement'||attempt.product_snapshot?.deliveryKind!=='supporter_receipt'||attempt.product_snapshot?.environment!==(attempt.checkout_mode==='live'?'live':'test')||digitalTaxRefunded<0||digitalTaxRefunded>tax||cookiejarProductRefunded<0||cookiejarProductRefunded>attempt.amount_minor))throw fail('COOKIEJAR_RECEIPT_MISMATCH');
  if(cookiejar&&status==='REFUNDED'&&cookiejarProductRefunded<attempt.amount_minor)throw fail('COOKIEJAR_REFUND_ALLOCATION_NEEDS_REVIEW');
  const fullyRefunded=physical?refunded>=total!||status==='REFUNDED':cookiejar?cookiejarProductRefunded>=attempt.amount_minor:refunded>=attempt.amount_minor||status==='REFUNDED';
  return tx(sql=>{
    const current=sql.query('SELECT * FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0];
    if(current.shopify_order_id&&current.shopify_order_id!==order.id)throw new HttpError(409,'ORDER_BINDING_CONFLICT');
    if(current.refunded_minor>refunded)throw new HttpError(409,'REFUND_REGRESSION');
    const first=!sql.query('SELECT 1 FROM commerce_financial_events WHERE source_key=?1',[`sale:${order.id}`]).rowCount;
    if(first){
      event(sql,checkoutId,`sale:${order.id}`,'sale',attempt.amount_minor,'shopify',{draftId:draft.id,orderId:order.id});
      if(shipping!>0)event(sql,checkoutId,`shipping:${order.id}`,'buyer_shipping_collected',shipping!,'shopify',{orderId:order.id});
      if(tax>0)event(sql,checkoutId,`tax:${order.id}`,'sales_tax_collected',tax,'shopify',{orderId:order.id});
      if(!physical&&refunded===0&&current.delivery_kind==='entitlement'&&current.product_id===DUNE_PASS_ID){
        if(!current.user_id||!['test','live'].includes(current.product_snapshot?.environment)||current.product_snapshot.environment!==(current.checkout_mode==='shopify_test'?'test':'live'))throw new HttpError(409,'DUNE_IDENTITY_OR_ENVIRONMENT_MISMATCH');
        sql.query("INSERT INTO commerce_access_grants(id,user_id,product_id,capability,environment,source_kind,source_ref,checkout_id) VALUES(?1,?2,?3,?4,?5,'paid_checkout',?6,?6) ON CONFLICT(environment,capability,source_kind,source_ref) DO NOTHING",[id('acg'),current.user_id,DUNE_PASS_ID,DUNE_CAPABILITY,current.product_snapshot.environment,checkoutId]);
        sql.query("INSERT INTO outbox(id,kind,payload) VALUES(?1,'paid_dune_receipt',?2)",[id('out'),{checkoutId,email:current.email,gameUrl:duneReturnUrl()}]);
      }
      if(cookiejar){
        sql.query("INSERT INTO cookiejar_supporter_purchases(checkout_id,environment,paid_minor,refunded_product_minor,status) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(checkout_id) DO NOTHING",[checkoutId,current.product_snapshot.environment,current.amount_minor,cookiejarProductRefunded,fullyRefunded?'refunded':'active']);
        if(!fullyRefunded)sql.query("INSERT INTO outbox(id,kind,payload) VALUES(?1,'paid_cookiejar_receipt',?2)",[id('out'),{checkoutId,email:current.email,returnUrl:current.product_snapshot.returnUrl}]);
      }
      if(!physical&&refunded===0&&current.delivery_kind==='download'){
        sql.query("INSERT INTO paid_digital_grants(id,checkout_id,user_id,product_id,asset_sha256) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(checkout_id) DO NOTHING",[id('pgr'),checkoutId,current.user_id,FIELD_GUIDE_ID,current.asset_sha256]);
        queueReceipt(sql,{id:current.id,email:current.email});
      }
    }
    if(physical){
      for(const refund of refundRows){
        const prior=sql.query('SELECT * FROM physical_refund_movements WHERE checkout_id=?1 AND refund_id=?2',[checkoutId,refund.id]).rows[0];
        if(prior){if(prior.product_minor!==refund.product||prior.shipping_minor!==refund.shipping||prior.tax_minor!==refund.tax||prior.total_minor!==refund.total)throw new HttpError(409,'REFUND_REPLAY_MISMATCH');continue;}
        sql.query('INSERT INTO physical_refund_movements(checkout_id,refund_id,product_minor,shipping_minor,tax_minor,total_minor) VALUES(?1,?2,?3,?4,?5,?6)',[checkoutId,refund.id,refund.product,refund.shipping,refund.tax,refund.total]);
        if(refund.product)event(sql,checkoutId,`product_refund:${refund.id}`,'refund',-refund.product,'shopify',{orderId:order.id,refundId:refund.id});
        if(refund.shipping)event(sql,checkoutId,`shipping_refund:${refund.id}`,'buyer_shipping_refunded',-refund.shipping,'shopify',{orderId:order.id,refundId:refund.id});
        if(refund.tax)event(sql,checkoutId,`tax_refund:${refund.id}`,'sales_tax_refunded',-refund.tax,'shopify',{orderId:order.id,refundId:refund.id});
      }
    }else if(refunded>current.refunded_minor){
      const delta=refunded-current.refunded_minor;
      const taxRefunded=tax-currentTax;
      if(taxRefunded<current.refunded_tax_minor||taxRefunded>refunded||taxRefunded<0)throw new HttpError(409,'TAX_REFUND_NEEDS_REVIEW');
      const taxDelta=taxRefunded-current.refunded_tax_minor;
      if(delta>taxDelta)event(sql,checkoutId,`refund:${order.id}:${refunded}`,'refund',-(delta-taxDelta),'shopify',{orderId:order.id,cumulativeMinor:refunded});
      if(taxDelta>0)event(sql,checkoutId,`tax_refund:${order.id}:${taxRefunded}`,'sales_tax_refunded',-taxDelta,'shopify',{orderId:order.id,cumulativeMinor:taxRefunded});
    }
    const shippingRefunded=physical?refundRows.reduce((n,r)=>n+r.shipping,0):0;
    const taxRefunded=physical?refundRows.reduce((n,r)=>n+r.tax,0):tax-currentTax;
    if(cookiejar){
      const previous=sql.query('SELECT refunded_product_minor FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkoutId]).rows[0];
      if(!previous||previous.refunded_product_minor>cookiejarProductRefunded)throw new HttpError(409,'COOKIEJAR_REFUND_REGRESSION');
      sql.query('UPDATE cookiejar_supporter_purchases SET refunded_product_minor=?2,status=?3,updated_at=CURRENT_TIMESTAMP WHERE checkout_id=?1',[checkoutId,cookiejarProductRefunded,fullyRefunded?'refunded':'active']);
    }
    if(physical&&(shippingRefunded>shipping!||taxRefunded>tax||refundRows.reduce((n,r)=>n+r.product,0)>attempt.amount_minor))throw new HttpError(409,'REFUND_ALLOCATION_NEEDS_REVIEW');
    const fulfillment=physical?(order.cancelledAt?'cancelled':order.fulfillments?.some(f=>f.status==='SUCCESS')?'shipped':order.displayFulfillmentStatus||'unfulfilled'):'unknown';
    sql.query('UPDATE checkout_attempts SET shopify_order_id=?2,status=?3,refunded_minor=?4,refunded_tax_minor=?5,refunded_shipping_minor=?6,shipping_minor=?7,tax_minor=?8,checkout_mode=?9,fulfillment_status=?10,shopify_cancelled_at=?11,updated_at=CURRENT_TIMESTAMP WHERE id=?1',[checkoutId,order.id,fullyRefunded?'refunded':'paid',refunded,taxRefunded,shippingRefunded,shipping,tax,attempt.checkout_mode,fulfillment,order.cancelledAt||null]);
    if(!physical&&refunded>0){sql.query("UPDATE paid_digital_grants SET status='revoked' WHERE checkout_id=?1",[checkoutId]);sql.query("UPDATE commerce_access_grants SET status='revoked',revoked_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE checkout_id=?1 AND source_kind='paid_checkout'",[checkoutId]);}
    if(!cookiejar)queuePaidCollectible(sql,checkoutId);
    return {id:checkoutId,status:fullyRefunded?'refunded':'paid'};
  });
}

export async function reconcileOnePending():Promise<boolean>{
  const row=db().query("SELECT id FROM checkout_attempts WHERE shopify_draft_id IS NOT NULL AND status IN ('pending','paid','needs_review') AND updated_at<datetime(CURRENT_TIMESTAMP,'-1 minute') ORDER BY updated_at LIMIT 1").rows[0];
  if(!row)return false;
  try{await reconcileCheckout(row.id);db().query('UPDATE checkout_attempts SET updated_at=CURRENT_TIMESTAMP WHERE id=?1',[row.id]);}catch(e){db().query("UPDATE checkout_attempts SET status='needs_review',error_code=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[row.id,e instanceof HttpError?e.code:'RECONCILE_FAILED']);}
  return true;
}

export function requestPurchaseProof(checkoutId:string,email:string){
  if(!checkoutId||!emailPattern.test(email))return;
  tx(sql=>{
    const row=sql.query("SELECT id,email FROM checkout_attempts WHERE id=?1 AND lower(email)=lower(?2) AND status='paid' AND product_kind='digital' AND delivery_kind='download'",[checkoutId,email]).rows[0];
    if(!row)return;
    const recent=sql.query("SELECT 1 FROM purchase_claims WHERE checkout_id=?1 AND created_at>datetime(CURRENT_TIMESTAMP,'-15 minutes')",[checkoutId]);
    if(!recent.rowCount)queueReceipt(sql,{id:row.id,email:row.email});
  });
}
export function redeemPurchaseProof(raw:string){
  if(typeof raw!=='string'||raw.length>256)throw new HttpError(400,'INVALID_CLAIM');
  return tx(sql=>{
    const row=sql.query("UPDATE purchase_claims SET consumed_at=CURRENT_TIMESTAMP WHERE token_hash=?1 AND consumed_at IS NULL AND expires_at>CURRENT_TIMESTAMP RETURNING checkout_id",[hash(raw)]).rows[0];
    if(!row)throw new HttpError(400,'INVALID_CLAIM');
    const access=token();
    sql.query("INSERT INTO purchase_access(token_hash,checkout_id,expires_at) VALUES(?1,?2,datetime(CURRENT_TIMESTAMP,'+7 days'))",[hash(access),row.checkout_id]);
    return {checkoutId:row.checkout_id,access};
  });
}
function ownedGrants(a:Actor,accessRaw?:string){
  const userId=a.kind==='user'?a.userId:null;
  const accessHash=accessRaw?hash(accessRaw):null;
  return db().query("SELECT g.id,g.product_id,g.asset_sha256,g.status,g.checkout_id FROM paid_digital_grants g JOIN checkout_attempts c ON c.id=g.checkout_id LEFT JOIN purchase_access p ON p.checkout_id=c.id AND p.token_hash=?2 AND p.expires_at>CURRENT_TIMESTAMP WHERE (g.user_id=?1 AND ?1 IS NOT NULL) OR p.token_hash IS NOT NULL ORDER BY g.created_at DESC",[userId,accessHash]).rows;
}
export function paidLibrary(a:Actor,accessRaw?:string){return ownedGrants(a,accessRaw).map(g=>({id:g.id,productId:g.product_id,title:'RaidGuild Field Guide — PDF',status:g.status,downloadUrl:`/api/v1/digital/paid-grants/${g.id}/download`}));}
export function paidDownload(a:Actor,grantId:string,accessRaw?:string):Response{
  const grant=ownedGrants(a,accessRaw).find(g=>g.id===grantId&&g.status==='active');
  if(!grant)throw new HttpError(404,'NOT_FOUND');
  const asset=currentAsset();if(asset.sha256!==grant.asset_sha256)throw new HttpError(503,'DIGITAL_ASSET_VERSION_CHANGED');
  return new Response(Readable.toWeb(createReadStream(asset.path)) as ReadableStream,{headers:{'Content-Type':'application/pdf','Content-Length':String(asset.size),'Content-Disposition':'attachment; filename="raidguild-field-guide.pdf"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}

export async function deliverOneReceipt():Promise<boolean>{
  const lease=randomUUID();
  const row=db().query("UPDATE outbox SET claimed_at=CURRENT_TIMESTAMP,claim_token=?1 WHERE id=(SELECT id FROM outbox WHERE kind IN ('paid_pdf_receipt','paid_dune_receipt','paid_cookiejar_receipt') AND processed_at IS NULL AND (claimed_at IS NULL OR claimed_at<datetime(CURRENT_TIMESTAMP,'-2 minutes')) ORDER BY created_at LIMIT 1) RETURNING *",[lease]).rows[0];
  if(!row)return false;
  const payload=row.payload as {email:string;url?:string;gameUrl?:string;returnUrl?:string;checkoutId:string};
  const delivered=await sendTransactionalEmail({
    to:payload.email,
    subject:row.kind==='paid_dune_receipt'?'Your Dune Relay campaign pass':row.kind==='paid_cookiejar_receipt'?'Your CookieJar support receipt':'Your RaidGuild Field Guide purchase',
    text:row.kind==='paid_dune_receipt'?`Your campaign pass is linked to the RaidGuild Portal account used at checkout. Open Dune Relay: ${payload.gameUrl}\nYour Commerce library: ${process.env.APP_ORIGIN}/library\n\nPurchase reference: ${payload.checkoutId}`:row.kind==='paid_cookiejar_receipt'?`Thank you for supporting CookieJar. This is a receipt of support; it does not unlock features or grant governance rights. Visit CookieJar: ${payload.returnUrl}\n\nPurchase reference: ${payload.checkoutId}`:`Thank you for your RaidGuild Field Guide purchase. Open this single-use link to access your PDF: ${payload.url}\n\nPurchase reference: ${payload.checkoutId}`,
  });
  if(!delivered){db().query('UPDATE outbox SET claimed_at=NULL,claim_token=NULL WHERE id=?1 AND claim_token=?2 AND processed_at IS NULL',[row.id,lease]);return false}
  return db().query('UPDATE outbox SET processed_at=CURRENT_TIMESTAMP,claimed_at=NULL,claim_token=NULL WHERE id=?1 AND claim_token=?2 AND processed_at IS NULL',[row.id,lease]).rowCount===1;
}
