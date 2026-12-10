import {buyerDiscount,identityProvider} from './identity-policy';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { db, tx } from './db';
import { type Actor, HttpError, id, requireUser } from './security';
import { shopifyProduct, type ShopifyProduct } from './shopify';
import { paidCheckoutReadiness, dunePaidReadiness, cookiejarPaidReadiness, physicalCheckoutReadiness, physicalCheckoutEvidence, physicalCheckoutMode } from './config';
import { assertBoundProductCurrent } from './creator';
import { physicalPrice } from './physical-price';
import {DUNE_PASS_ID,DUNE_PASS_SLUG,activeDuneAccess,duneEnvironment,dunePassEnabled,duneFreeReady,duneSuggestedMinor,requirePortalBuyer} from './access-entitlements';
import {COOKIEJAR_SUPPORTER_ID,COOKIEJAR_SUPPORTER_SLUG,cookiejarEnabled,cookiejarSuggestedMinor,cookiejarPaymentMinimumMinor} from './cookiejar-supporter';

export const FIELD_GUIDE_ID = 'rg:digital:field-guide-pdf';
export const FIELD_GUIDE_SLUG = 'raidguild-field-guide-pdf';
const DEFAULT_FIELD_GUIDE_SUGGESTED_MINOR = 500;
const QUOTE_LIFETIME_SECONDS = 600;

export function digitalPocEnabled(): boolean { return process.env.APP_MODE === 'preview' && process.env.ENABLE_DIGITAL_POC === 'true'; }
export function portalPocEnabled(): boolean { return identityProvider()==='portal' && digitalPocEnabled() && process.env.ENABLE_PORTAL_AUTH_IN_PREVIEW === 'true'; }

export function suggestedMinor():number {
  const configured=process.env.FIELD_GUIDE_SUGGESTED_MINOR;
  if(configured===undefined||configured==='')return DEFAULT_FIELD_GUIDE_SUGGESTED_MINOR;
  if(!/^\d+$/.test(configured)||!Number.isSafeInteger(Number(configured))||Number(configured)<0||Number(configured)>10_000_000)throw new HttpError(503,'INVALID_SUGGESTED_PRICE');
  return Number(configured);
}

export function trustedPortalLaunchUrl():string|null {
  const raw=process.env.PORTAL_LAUNCH_URL,issuer=process.env.PORTAL_ISSUER;
  if(identityProvider()!=='portal'||!raw||!issuer)return null;
  try {
    const target=new URL(raw),source=new URL(issuer);
    if(target.protocol!=='https:'||source.protocol!=='https:'||target.username||target.password||target.hash||!(target.hostname===source.hostname||target.hostname.endsWith(`.${source.hostname}`)))return null;
    return target.toString();
  }catch{return null}
}

export function freeClaimReady():boolean {
  return portalPocEnabled()&&Boolean(process.env.PORTAL_ISSUER&&process.env.PORTAL_LAUNCH_SECRET)&&assetReady();
}

export function fieldGuideProduct() {
  const suggested=suggestedMinor(),ready=freeClaimReady();
  return {
    id: FIELD_GUIDE_ID, slug: FIELD_GUIDE_SLUG, revision: 1, source: 'local-digital' as const,
    body: {
      title: 'RaidGuild Field Guide — PDF',
      description: `Digital edition of the RaidGuild Field Guide. Choose what to contribute; $${(suggested/100).toFixed(2)} is suggested.${ready?' Sign in through RaidGuild Portal to claim a free copy.':' Free claims await Portal and file setup.'}`,
      type: 'digital' as const, priceMinor: suggested,
      currency: 'USD', image: '/field-guide-cover.png', pricing: { kind: 'suggested' as const, suggestedMinor: suggested, minimumMinor: 0, freeRequiresPortal: true, freeClaimReady: ready },
      variants: [] as { id:string; title:string; available:boolean; priceMinor:number; currency:string }[],
    },
  };
}
export function dunePassProduct(){
  const suggested=duneSuggestedMinor();
  return {id:DUNE_PASS_ID,slug:DUNE_PASS_SLUG,revision:1,source:'local-digital' as const,body:{title:'Dune Relay — The Continuing Journey',description:'Unlock Chapter 5 and future Dune Relay chapters as they are released. A RaidGuild Portal account is required. Choose what to contribute, including $0.',type:'digital' as const,priceMinor:suggested,currency:'USD',image:'/dune-relay-pass.svg',pricing:{kind:'suggested' as const,suggestedMinor:suggested,minimumMinor:0,freeRequiresPortal:true,freeClaimReady:duneFreeReady()},deliveryKind:'entitlement' as const,variants:[] as {id:string;title:string;available:boolean;priceMinor:number;currency:string}[]}};
}

export function discountBps(a: Actor): number {
  return buyerDiscount(a).bps;
}

export function floorMinor(productionMinor:number,handlingMinor:number,feeBps:number,feeFixedMinor:number):number {
  for (const n of [productionMinor,handlingMinor,feeBps,feeFixedMinor]) if(!Number.isSafeInteger(n)||n<0) throw new HttpError(422,'INVALID_COST');
  if(feeBps>=10000) throw new HttpError(422,'INVALID_COST');
  return Math.ceil((productionMinor+handlingMinor+feeFixedMinor)*10000/(10000-feeBps));
}

export function tierPrice(baseMinor:number,bps:number,floor:number):number {
  if(!Number.isSafeInteger(baseMinor)||baseMinor<0||!Number.isSafeInteger(bps)||bps<0||bps>10000||!Number.isSafeInteger(floor)||floor<0) throw new HttpError(422,'INVALID_PRICE');
  // The discounted payable price rounds up to a cent, so the fractional discount rounds down. The verified floor still wins.
  return Math.max(Math.ceil(baseMinor*(10000-bps)/10000),floor);
}

function verifiedCost(variantId:string) {
  const result=db().query('SELECT * FROM verified_variant_costs WHERE variant_id=?1 AND expires_at>CURRENT_TIMESTAMP AND verified_at<=CURRENT_TIMESTAMP',[variantId]);
  return result.rows[0];
}

function configuredAsset():{path:string;sha256:string;size:number} {
  const raw=process.env.DIGITAL_FIELD_GUIDE_ASSET_PATH;
  const expected=process.env.DIGITAL_FIELD_GUIDE_SHA256?.toLowerCase();
  if(!raw||!isAbsolute(raw)||!expected||!/^[a-f0-9]{64}$/.test(expected)) throw new HttpError(503,'DIGITAL_ASSET_NOT_CONFIGURED');
  let path:string,size:number,digest:string;
  try {
    path=realpathSync(raw);
    if(process.env.NODE_ENV==='production'&&!path.startsWith('/data/assets/')) throw new Error('wrong mount');
    const info=statSync(path); if(!info.isFile()||info.size<100||info.size>100_000_000) throw new Error('invalid asset');
    size=info.size;
    digest=createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch { throw new HttpError(503,'DIGITAL_ASSET_UNAVAILABLE'); }
  if(digest!==expected) throw new HttpError(503,'DIGITAL_ASSET_CHECKSUM_MISMATCH');
  return {path,sha256:digest,size};
}

export function assetReady():boolean {try { configuredAsset(); return true; } catch { return false; }}
export function currentAsset(){return configuredAsset()}

export async function createQuote(a:Actor,input:unknown) {
  if(!digitalPocEnabled()&&!dunePassEnabled()&&!cookiejarEnabled()&&!(process.env.APP_MODE==='preview'&&(process.env.ENABLE_PHYSICAL_TEST_CHECKOUT==='true'||process.env.ENABLE_PHYSICAL_LIVE_CHECKOUT==='true'))) throw new HttpError(404,'NOT_FOUND');
  const body=input as {productId?:unknown;variantId?:unknown;amountMinor?:unknown;checkoutIntent?:unknown};
  if(!body||typeof body.productId!=='string') throw new HttpError(422,'INVALID_QUOTE');
  if(body.productId===COOKIEJAR_SUPPORTER_ID||body.productId===COOKIEJAR_SUPPORTER_SLUG){
    if(!cookiejarEnabled())throw new HttpError(404,'NOT_FOUND');
    if(body.variantId!==undefined||body.checkoutIntent!==undefined||body.amountMinor!==undefined&&(!Number.isSafeInteger(body.amountMinor)||Number(body.amountMinor)<1||Number(body.amountMinor)>10_000_000))throw new HttpError(422,'INVALID_AMOUNT');
    const suggested=cookiejarSuggestedMinor(),amount=body.amountMinor===undefined?suggested:Number(body.amountMinor);
    const floor=cookiejarPaymentMinimumMinor(),readiness=cookiejarPaidReadiness();
    const status=amount<floor?'below_payment_cost':readiness.length?'paid_checkout_unavailable':'ready_paid';
    const quote={id:id('quo'),productId:COOKIEJAR_SUPPORTER_ID,variantId:null,baseMinor:suggested,requestedMinor:amount,discountBps:0,finalMinor:amount,status,reason:status==='below_payment_cost'?'PAYMENT_COST_FLOOR':readiness[0]||null,currency:'USD',expiresInSeconds:QUOTE_LIFETIME_SECONDS};
    tx(sql=>sql.query("INSERT INTO price_quotes(id,actor_key,user_id,product_id,variant_id,currency,base_minor,requested_minor,discount_bps,floor_minor,final_minor,status,reason,snapshot,expires_at) VALUES(?1,?2,?3,?4,NULL,'USD',?5,?6,0,?7,?8,?9,?10,?11,datetime(CURRENT_TIMESTAMP,'+10 minutes'))",[quote.id,a.key,a.userId||null,COOKIEJAR_SUPPORTER_ID,suggested,amount,floor,amount,status,quote.reason,{deliveryKind:'supporter_receipt',checkoutMode:process.env.COMMERCE_CHECKOUT_MODE}]));
    return quote;
  }
  if(body.productId===DUNE_PASS_ID||body.productId===DUNE_PASS_SLUG){
    if(!dunePassEnabled())throw new HttpError(404,'NOT_FOUND');
    const userId=requirePortalBuyer(a),environment=duneEnvironment();
    if(body.variantId!==undefined||body.amountMinor!==undefined&&(!Number.isSafeInteger(body.amountMinor)||Number(body.amountMinor)<0||Number(body.amountMinor)>10_000_000))throw new HttpError(422,'INVALID_AMOUNT');
    const suggested=duneSuggestedMinor();
    const amount=body.amountMinor===undefined?0:Number(body.amountMinor);
    if(amount===0&&!duneFreeReady())throw new HttpError(503,'DUNE_FREE_CLAIM_NOT_READY');
    if(activeDuneAccess(userId,environment))return {id:null,productId:DUNE_PASS_ID,variantId:null,baseMinor:suggested,requestedMinor:amount,discountBps:0,finalMinor:0,status:'already_unlocked',reason:null,currency:'USD',expiresInSeconds:0};
    const feeBps=Number(process.env.DIGITAL_PAYMENT_FEE_BPS||290),fixed=Number(process.env.DIGITAL_PAYMENT_FEE_FIXED_MINOR||30);
    const floor=floorMinor(0,0,feeBps,fixed);
    const readiness=amount>0?dunePaidReadiness():[];
    const status=amount===0?'ready_free':amount<floor?'below_payment_cost':readiness.length?'paid_checkout_unavailable':'ready_paid';
    const reason=status==='below_payment_cost'?'PAYMENT_COST_FLOOR':status==='paid_checkout_unavailable'?readiness[0]:null;
    const quote={id:id('quo'),productId:DUNE_PASS_ID,variantId:null,baseMinor:suggested,requestedMinor:amount,discountBps:0,finalMinor:amount,status,reason,currency:'USD',expiresInSeconds:QUOTE_LIFETIME_SECONDS};
    tx(sql=>sql.query("INSERT INTO price_quotes(id,actor_key,user_id,product_id,variant_id,currency,base_minor,requested_minor,discount_bps,floor_minor,final_minor,status,reason,snapshot,expires_at) VALUES(?1,?2,?3,?4,NULL,'USD',?5,?6,0,?7,?8,?9,?10,?11,datetime(CURRENT_TIMESTAMP,'+10 minutes'))",[quote.id,a.key,userId,DUNE_PASS_ID,suggested,amount,amount===0?0:floor,amount,status,reason,{environment,deliveryKind:'entitlement',capability:'dune-relay:campaign-pass'}]));
    return quote;
  }
  if(body.productId===FIELD_GUIDE_ID||body.productId===FIELD_GUIDE_SLUG) {
    if(!digitalPocEnabled())throw new HttpError(404,'NOT_FOUND');
    if(body.variantId!==undefined||body.amountMinor!==undefined&&(!Number.isSafeInteger(body.amountMinor)||Number(body.amountMinor)<0||Number(body.amountMinor)>10_000_000)) throw new HttpError(422,'INVALID_AMOUNT');
    const suggested=suggestedMinor();
    const amount=body.amountMinor===undefined?suggested:Number(body.amountMinor);
    if(amount===0&&!freeClaimReady())throw new HttpError(503,'FREE_CLAIM_NOT_READY');
    if(amount===0&&!a.portalAuthenticated) throw new HttpError(401,'PORTAL_LOGIN_REQUIRED');
    const asset=assetReady()?configuredAsset():null;
    const feeBps=Number(process.env.DIGITAL_PAYMENT_FEE_BPS||290);
    const fixed=Number(process.env.DIGITAL_PAYMENT_FEE_FIXED_MINOR||30);
    const paidFloor=floorMinor(0,0,feeBps,fixed);
    const status=amount===0?'ready_free':amount<paidFloor?'below_payment_cost':paidCheckoutReadiness().length?'paid_checkout_unavailable':'ready_paid';
    const quote={id:id('quo'),productId:FIELD_GUIDE_ID,variantId:null,baseMinor:suggested,requestedMinor:amount,discountBps:0,floorMinor:amount===0?0:paidFloor,finalMinor:amount,status,reason:status==='below_payment_cost'?'PAYMENT_COST_FLOOR':status==='paid_checkout_unavailable'?'PAID_CHECKOUT_NOT_CONFIGURED':null,currency:'USD',expiresInSeconds:QUOTE_LIFETIME_SECONDS};
    tx(sql=>sql.query("INSERT INTO price_quotes(id,actor_key,user_id,product_id,variant_id,currency,base_minor,requested_minor,discount_bps,floor_minor,final_minor,status,reason,snapshot,expires_at) VALUES(?1,?2,?3,?4,NULL,'USD',?5,?6,0,?7,?8,?9,?10,?11,datetime(CURRENT_TIMESTAMP,'+10 minutes'))",[quote.id,a.key,a.userId||null,quote.productId,quote.baseMinor,amount,quote.floorMinor,amount,status,quote.reason,JSON.stringify({assetSha256:asset?.sha256||null,suggestedMinor:suggested})]));
    const {floorMinor:internalFloor,...publicQuote}=quote; return publicQuote;
  }
  if(typeof body.variantId!=='string'||body.amountMinor!==undefined) throw new HttpError(422,'INVALID_QUOTE');
  const product:ShopifyProduct=await shopifyProduct(body.productId);
  await assertBoundProductCurrent(product.id);
  if(product.body.type!=='physical') throw new HttpError(422,'UNSUPPORTED_PRODUCT');
  const variant=product.body.variants.find(v=>v.id===body.variantId);
  if(!variant||!variant.available||variant.currency!=='USD') throw new HttpError(422,'UNAVAILABLE_VARIANT');
  if(body.checkoutIntent==='shopify_test'||body.checkoutIntent==='live'){
    const mode=body.checkoutIntent;
    const reasons=mode!==physicalCheckoutMode()?['PHYSICAL_CHECKOUT_MODE_MISMATCH']:physicalCheckoutReadiness(product.id,mode);
    const evidence=physicalCheckoutEvidence(product.id,mode);
    const price=physicalPrice(a,product.id,variant.id,variant.priceMinor,mode);
    const status=reasons.length?(mode==='live'?'physical_live_unavailable':'physical_test_unavailable'):price.status;
    const quote={id:id('quo'),productId:product.id,variantId:variant.id,baseMinor:variant.priceMinor,requestedMinor:null,discountBps:price.discountBps,discountMinor:price.discountMinor,finalMinor:status==='ready_physical_test'||status==='ready_physical_live'?price.finalMinor:null,status,reason:reasons[0]||price.reason,currency:'USD',expiresInSeconds:QUOTE_LIFETIME_SECONDS,checkoutMode:mode,simulation:mode==='shopify_test',tier:price.tier,floorApplied:price.floorApplied};
    tx(sql=>sql.query("INSERT INTO price_quotes(id,actor_key,user_id,product_id,variant_id,currency,base_minor,requested_minor,discount_bps,floor_minor,final_minor,status,reason,snapshot,expires_at) VALUES(?1,?2,?3,?4,?5,'USD',?6,NULL,?7,NULL,?8,?9,?10,?11,datetime(CURRENT_TIMESTAMP,'+10 minutes'))",[quote.id,a.key,a.userId||null,product.id,variant.id,variant.priceMinor,price.discountBps,quote.finalMinor,status,quote.reason,{checkoutMode:mode,provider:evidence?.provider||null,holdReference:mode==='shopify_test'&&evidence&&'holdReference'in evidence?evidence.holdReference:null,shippingReference:evidence?.shippingReference||null,productTitle:product.body.title,variantTitle:variant.title,costFingerprint:price.costFingerprint,costVerified:price.costVerified,buyerShippingVerified:price.buyerShippingVerified,tier:price.tier,retailMinor:variant.priceMinor,discountMinor:price.discountMinor,floorApplied:price.floorApplied}]));
    return quote;
  }
  if(body.checkoutIntent!==undefined)throw new HttpError(422,'INVALID_CHECKOUT_INTENT');
  const cost=verifiedCost(variant.id);
  const discount=discountBps(a);
  const costReady=!!cost&&cost.buyer_shipping_verified===1;
  const floor=costReady?floorMinor(cost.production_minor,cost.handling_minor,cost.payment_fee_bps,cost.payment_fee_fixed_minor):null;
  const safe=costReady&&variant.priceMinor>=floor!;
  const final=safe?tierPrice(variant.priceMinor,discount,floor!):null;
  const status=safe?'paid_checkout_unavailable':costReady?'below_cost':'cost_unverified';
  const reason=safe?'PAID_CHECKOUT_NOT_CONFIGURED':costReady?'BASE_PRICE_BELOW_COST':'COST_OR_SHIPPING_UNVERIFIED';
  const quote={id:id('quo'),productId:product.id,variantId:variant.id,baseMinor:variant.priceMinor,requestedMinor:null,discountBps:discount,floorMinor:floor,finalMinor:final,status,reason,currency:'USD',expiresInSeconds:QUOTE_LIFETIME_SECONDS};
  tx(sql=>sql.query("INSERT INTO price_quotes(id,actor_key,user_id,product_id,variant_id,currency,base_minor,requested_minor,discount_bps,floor_minor,final_minor,status,reason,snapshot,expires_at) VALUES(?1,?2,?3,?4,?5,'USD',?6,NULL,?7,?8,?9,?10,?11,?12,datetime(CURRENT_TIMESTAMP,'+10 minutes'))",[quote.id,a.key,a.userId||null,product.id,variant.id,variant.priceMinor,discount,floor,final,status,quote.reason,JSON.stringify({productSlug:product.slug,costVerifiedAt:cost?.verified_at||null,costExpiresAt:cost?.expires_at||null,buyerShippingVerified:!!cost?.buyer_shipping_verified})]));
  const {floorMinor:internalFloor,...publicQuote}=quote; return publicQuote;
}

export function freeClaim(a:Actor,quoteId:string) {
  if(!digitalPocEnabled()) throw new HttpError(404,'NOT_FOUND');
  const userId=requireUser(a);
  if(!a.portalAuthenticated) throw new HttpError(401,'PORTAL_LOGIN_REQUIRED');
  if(!freeClaimReady())throw new HttpError(503,'FREE_CLAIM_NOT_READY');
  const asset=configuredAsset();
  return tx(sql=>{
    const q=sql.query("SELECT * FROM price_quotes WHERE id=?1 AND user_id=?2 AND status='ready_free' AND final_minor=0 AND expires_at>CURRENT_TIMESTAMP",[quoteId,userId]).rows[0];
    if(!q||q.product_id!==FIELD_GUIDE_ID||q.snapshot.assetSha256!==asset.sha256) throw new HttpError(404,'QUOTE_NOT_FOUND');
    const prior=sql.query('SELECT id,status FROM digital_grants WHERE user_id=?1 AND product_id=?2 AND asset_sha256=?3',[userId,FIELD_GUIDE_ID,asset.sha256]);
    if(prior.rowCount)return {grantId:prior.rows[0].id,status:prior.rows[0].status};
    const grantId=id('grt');
    sql.query('INSERT INTO digital_grants(id,quote_id,user_id,product_id,asset_sha256) VALUES(?1,?2,?3,?4,?5)',[grantId,quoteId,userId,FIELD_GUIDE_ID,asset.sha256]);
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id) VALUES(?1,?2,?3,?4)',[id('evt'),a.key,'digital.free_claim',grantId]);
    return {grantId,status:'active'};
  });
}

export function digitalLibrary(a:Actor) {
  if(!digitalPocEnabled()||a.kind!=='user'||!a.userId)return [];
  return db().query("SELECT id,product_id,status,created_at FROM digital_grants WHERE user_id=?1 ORDER BY created_at DESC",[a.userId]).rows.map(row=>({id:row.id,productId:row.product_id,title:'RaidGuild Field Guide — PDF',status:row.status,downloadUrl:`/api/v1/digital/grants/${row.id}/download`}));
}

export function download(a:Actor,grantId:string):Response {
  if(!digitalPocEnabled()) throw new HttpError(404,'NOT_FOUND');
  const userId=requireUser(a);
  const grant=db().query("SELECT asset_sha256 FROM digital_grants WHERE id=?1 AND user_id=?2 AND status='active'",[grantId,userId]).rows[0];
  if(!grant)throw new HttpError(404,'NOT_FOUND');
  const asset=configuredAsset();
  if(grant.asset_sha256!==asset.sha256) throw new HttpError(503,'DIGITAL_ASSET_VERSION_CHANGED');
  const stream=Readable.toWeb(createReadStream(resolve(asset.path))) as ReadableStream;
  return new Response(stream,{headers:{'Content-Type':'application/pdf','Content-Length':String(asset.size),'Content-Disposition':'attachment; filename="raidguild-field-guide.pdf"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
