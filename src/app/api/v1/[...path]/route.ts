import {createHash} from 'node:crypto';
import * as collectibles from '@/lib/collectibles';
import {readFile} from 'node:fs/promises';
import { NextRequest } from 'next/server';
import { db, tx } from '@/lib/db';
import { actor, anonymousCookie, anonymousToken, assertDemo, canonicalHash, createSession, guestCookie, guestToken, hash, HttpError, id, requireOrigin, sessionCookie, token } from '@/lib/security';
import * as d from '@/lib/domain';
import { appMode, assertPreviewReadOnly, catalogProvider, publicConfig } from '@/lib/config';
import { shopifyCatalog, shopifyProduct } from '@/lib/shopify';
import * as pricing from '@/lib/pricing';
import {DUNE_PASS_ID,DUNE_PASS_SLUG,claimDunePass,dunePassEnabled,dunePassLibrary,activeDuneAccess,duneEnvironment} from '@/lib/access-entitlements';
import {COOKIEJAR_SUPPORTER_ID,COOKIEJAR_SUPPORTER_SLUG,COOKIEJAR_SHOPIFY_PRODUCT_ID,cookiejarEnabled,cookiejarProduct} from '@/lib/cookiejar-supporter';
import * as paid from '@/lib/paid-checkout';
import * as finance from '@/lib/finance';
import * as creator from '@/lib/creator';
import { after } from 'next/server';
import { CATALOG_CATEGORIES, withCategory, type CatalogCategory } from '@/lib/catalog-category';
import {publicProductAllowed} from '@/lib/store-presets';
import {saveStorefrontSettings,storefrontSettings} from '@/lib/storefront-settings';

export const runtime='nodejs';
type Ctx={params:Promise<{path:string[]}>};
const json=(data:unknown,status=200,headers?:HeadersInit)=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
async function body(req:Request) { try { return await req.json(); } catch { throw new HttpError(400,'INVALID_JSON'); } }
function key(req:Request){ return req.headers.get('Idempotency-Key')||undefined; }
function financeWrite<T>(req:Request,a:Awaited<ReturnType<typeof actor>>,op:string,input:unknown,fn:()=>T,status=200){const out=d.idem(a,op,key(req),input,()=>({status,data:fn()}));return json(out.data,out.status);}
function browserMutation(req:Request){ if(!req.headers.get('authorization')) requireOrigin(req); }
function guestAccess(req:Request){ return req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('rg_commerce_claim='))?.slice('rg_commerce_claim='.length); }
function paidAccess(req:Request){return req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('rg_paid_purchase='))?.slice('rg_paid_purchase='.length);}
function assertPublicProduct(productId:unknown){if(typeof productId==='string'&&!publicProductAllowed(productId))throw new HttpError(404,'NOT_FOUND');}
function assertPublicQuote(quoteId:unknown){if(typeof quoteId!=='string')return;const row=db().query('SELECT product_id FROM price_quotes WHERE id=?1',[quoteId]).rows[0];if(row)assertPublicProduct(row.product_id);}
type CatalogItem={id:string;slug:string;category?:CatalogCategory|null;body:{title:string;description:string;type:string;priceMinor:number;image?:string;images?:{url:string}[]}};
function filteredCatalog<T extends CatalogItem>(items:T[],url:string):T[]{
  const params=new URL(url).searchParams;
  const q=(params.get('q')||'').trim().toLocaleLowerCase();
  const type=params.get('type')||'all';
  const category=params.get('category')||'all';
  const sort=params.get('sort')||'default';
  if(q.length>100||!['all','physical','digital'].includes(type)||!['all',...CATALOG_CATEGORIES.map(item=>item.id)].includes(category)||!['default','title','price_asc','price_desc'].includes(sort))throw new HttpError(422,'INVALID_CATALOG_FILTER');
  const result=items.filter(item=>(type==='all'||item.body.type===type)&&(category==='all'||item.category===category)&&(!q||`${item.body.title} ${item.body.description}`.toLocaleLowerCase().includes(q)));
  if(sort==='title')result.sort((a,b)=>a.body.title.localeCompare(b.body.title));
  if(sort==='price_asc')result.sort((a,b)=>a.body.priceMinor-b.body.priceMinor);
  if(sort==='price_desc')result.sort((a,b)=>b.body.priceMinor-a.body.priceMinor);
  return result;
}
async function publicCatalog():Promise<{items:CatalogItem[];degraded:null|{shopifyUnavailable:true;message:string}}>{
  let items:CatalogItem[]=[];
  let degraded:null|{shopifyUnavailable:true;message:string}=null;
  if(catalogProvider()==='shopify'){
    try{const products=await shopifyCatalog();const visible=await Promise.all(products.map(item=>creator.catalogVisible(item.id)));items=products.filter((item,index)=>item.id!==COOKIEJAR_SHOPIFY_PRODUCT_ID&&visible[index]&&publicProductAllowed(item.id));}catch(e){if(!pricing.digitalPocEnabled()&&!dunePassEnabled()&&!cookiejarEnabled())throw e;degraded={shopifyUnavailable:true,message:'Physical catalog temporarily unavailable.'}}
  }else items=(d.catalog() as CatalogItem[]).filter(item=>publicProductAllowed(item.id));
  if(pricing.digitalPocEnabled()&&publicProductAllowed(pricing.FIELD_GUIDE_ID))items.push(pricing.fieldGuideProduct());
  if(dunePassEnabled()&&publicProductAllowed(DUNE_PASS_ID))items.push(pricing.dunePassProduct());
  if(cookiejarEnabled()&&publicProductAllowed(COOKIEJAR_SUPPORTER_ID))items.push(cookiejarProduct());
  return {items:items.map(withCategory),degraded};
}
async function dispatch(req:NextRequest,ctx:Ctx):Promise<Response>{
  const p=(await ctx.params).path, method=req.method;
  const path=p.join('/');
  const pricingMutation=method==='POST'&&['pricing/quotes','digital/free-claims','digital/paid-checkouts','physical/checkouts','physical/test-checkouts','digital/purchase-claims/request','digital/purchase-claims/redeem'].includes(path);
  const financeMutation=method==='POST'&&path.startsWith('finance/');
  const creatorMutation=creator.creatorEnabled()&&p[0]==='creator'&&['POST','PATCH'].includes(method);
  const collectibleMutation=['POST','DELETE'].includes(method)&&p[0]==='checkouts'&&p[2]==='collectible'&&!p[3];
  const portalLogout=method==='POST'&&path==='session/logout';
  if(method!=='GET'&&!(collectibleMutation||creatorMutation||method==='PATCH'&&path==='manage/storefront'||(pricing.digitalPocEnabled()||dunePassEnabled()||cookiejarEnabled()||process.env.ENABLE_PHYSICAL_LIVE_CHECKOUT==='true')&&(pricingMutation||portalLogout||financeMutation)||process.env.APP_MODE==='preview'&&process.env.ENABLE_PHYSICAL_TEST_CHECKOUT==='true'&&method==='POST'&&['pricing/quotes','physical/checkouts','physical/test-checkouts'].includes(path)||creator.creatorEnabled()&&portalLogout)) assertPreviewReadOnly();
  if(method==='GET'&&p[0]==='collectibles'&&p[1]&&['metadata','artwork'].includes(p[2])&&!p[3]){
    const row=collectibles.publicCollectible(p[1]);
    if(p[2]==='metadata')return Response.json(JSON.parse(row.metadata),{headers:{'Cache-Control':'public,max-age=31536000,immutable'}});
    const bytes=await readFile(row.artwork_path);if(createHash('sha256').update(bytes).digest('hex')!==row.artwork_sha256)throw new HttpError(503,'COLLECTIBLE_ARTWORK_INTEGRITY_ERROR');
    return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'image/png','Cache-Control':'public,max-age=31536000,immutable','X-Content-Type-Options':'nosniff'}});
  }
  if(method==='GET'&&p.join('/')==='config') return json(publicConfig());
  if(method==='GET'&&path==='storefront'){const state=storefrontSettings();const {items}=await publicCatalog();return json({...state,slots:state.slots.flatMap(slot=>{const product=items.find(item=>item.id===slot.productId);if(!product)return [];const images=[product.body.image,...(product.body.images||[]).map(item=>item.url)];return [{...slot,galleryImageUrl:slot.galleryImageUrl&&images.includes(slot.galleryImageUrl)?slot.galleryImageUrl:null}];})});}
  if(method==='GET'&&p.join('/')==='catalog/products') {
    const {items,degraded}=await publicCatalog();
    return json({items:filteredCatalog(items,req.url),degraded});
  }
  if(method==='GET'&&p[0]==='catalog'&&p[1]==='products'&&p[2]) {
    const identifier=p[2]==='gid:'&&p[3]==='shopify'?`gid://${p.slice(3).join('/')}`:p.slice(2).join('/');
    if(pricing.digitalPocEnabled()&&[pricing.FIELD_GUIDE_ID,pricing.FIELD_GUIDE_SLUG].includes(identifier)){if(!publicProductAllowed(pricing.FIELD_GUIDE_ID))throw new HttpError(404,'NOT_FOUND');return json(withCategory(pricing.fieldGuideProduct()));}
    if(dunePassEnabled()&&[DUNE_PASS_ID,DUNE_PASS_SLUG].includes(identifier)){if(!publicProductAllowed(DUNE_PASS_ID))throw new HttpError(404,'NOT_FOUND');return json(withCategory(pricing.dunePassProduct()));}
    if(cookiejarEnabled()&&[COOKIEJAR_SUPPORTER_ID,COOKIEJAR_SUPPORTER_SLUG].includes(identifier)){if(!publicProductAllowed(COOKIEJAR_SUPPORTER_ID))throw new HttpError(404,'NOT_FOUND');return json(withCategory(cookiejarProduct()));}
    if(identifier===COOKIEJAR_SHOPIFY_PRODUCT_ID)throw new HttpError(404,'NOT_FOUND');
    const product=catalogProvider()==='shopify'?await shopifyProduct(identifier):d.product(identifier);
    if(!publicProductAllowed(product.id))throw new HttpError(404,'NOT_FOUND');
    if(catalogProvider()==='shopify'&&!await creator.catalogVisible(product.id))throw new HttpError(404,'NOT_FOUND');
    return json(withCategory(product as CatalogItem));
  }
  if(appMode()==='preview'&&!pricing.digitalPocEnabled()&&!dunePassEnabled()&&!cookiejarEnabled()&&process.env.ENABLE_PHYSICAL_TEST_CHECKOUT!=='true'&&process.env.ENABLE_PHYSICAL_LIVE_CHECKOUT!=='true'&&!creator.creatorEnabled()&&path!=='manage/storefront') throw new HttpError(404,'PREVIEW_ONLY');
  const a=await actor(req);
  if(method!=='GET') browserMutation(req);
  if(path==='manage/storefront'){
    if(a.kind!=='user'||!a.roles.includes('manager'))throw new HttpError(403,'MANAGER_REQUIRED');
    if(method==='GET')return json(storefrontSettings());
    if(method==='PATCH'){
      const input=await body(req);
      const products=Array.isArray(input?.slots)&&input.slots.length?(await publicCatalog()).items:[];
      const out=d.idem(a,'storefront.features.update',key(req),input,sql=>({status:200,data:saveStorefrontSettings(sql,a,input,products)}));
      return json(out.data,out.status);
    }
  }
  if(p[0]==='checkouts'&&p[1]&&p[2]==='collectible'&&!p[3]){
    const proof={anonymous:anonymousToken(req),paid:paidAccess(req)};
    collectibles.requireCollectibles();collectibles.ownedCheckout(a,p[1],proof);
    if(method==='GET')return json(collectibles.collectibleView(p[1]));
    if(['POST','DELETE'].includes(method)){const input=method==='POST'?await body(req):{};const result=d.idem(a,'collectible.'+method,key(req),{id:p[1],input},sql=>({status:200,data:method==='POST'?collectibles.optInCollectible(sql,a,p[1],input,proof):collectibles.cancelCollectible(sql,a,p[1],proof)}));return json(result.data,result.status);}
  }
  if(method==='GET'&&path==='me/collectibles')return json(collectibles.listCollectibles(a,{anonymous:anonymousToken(req),paid:paidAccess(req)}));
  if(method==='GET'&&path==='me') return json({kind:a.kind,userId:a.userId||null,roles:a.roles,scopes:a.scopes,portalAuthenticated:!!a.portalAuthenticated,portalMember:!!a.portalMember,dunePassActive:!!(a.portalAuthenticated&&a.userId&&activeDuneAccess(a.userId,duneEnvironment()))},200,a.kind==='guest'&&!anonymousToken(req)?{'Set-Cookie':anonymousCookie(token())}:undefined);
  if(method!=='GET'&&a.kind==='guest'&&!anonymousToken(req)) throw new HttpError(401,'ANONYMOUS_SESSION_REQUIRED');
  if(creator.creatorEnabled()&&p[0]==='creator'){
    const input=method==='GET'?undefined:await body(req);
    const page=new URL(req.url).searchParams;const limit=Number(page.get('limit')||50),offset=Number(page.get('offset')||0);
    if(method==='GET'&&path==='creator/agreement')return json(creator.agreementFor(a));
    if(method==='POST'&&path==='creator/agreement/accept'){const out=d.idem(a,'creator.agreement.accept',key(req),input,sql=>({status:201,data:creator.acceptAgreement(a,input,sql)}));return json(out.data,out.status);}
    if(method==='GET'&&path==='creator/submissions')return json({items:creator.ownList(a,limit,offset)});
    if(method==='POST'&&path==='creator/submissions'){const out=d.idem(a,'creator.create',key(req),input,sql=>({status:201,data:creator.create(a,input,sql)}));return json(out.data,out.status);}
    if(method==='GET'&&p[1]==='submissions'&&p[2]&&!p[3])return json(creator.detail(a,p[2]));
    if(method==='PATCH'&&p[1]==='submissions'&&p[2]&&!p[3]){const out=d.idem(a,'creator.edit',key(req),{id:p[2],input},sql=>({status:200,data:creator.edit(a,p[2],input,sql)}));return json(out.data,out.status);}
    if(method==='POST'&&p[1]==='submissions'&&p[2]&&p[3]==='submit'){const out=d.idem(a,'creator.submit',key(req),{id:p[2],input},sql=>({status:200,data:creator.submit(a,p[2],input,sql)}));return json(out.data,out.status);}
    if(method==='GET'&&path==='creator/manage/review')return json({items:creator.queue(a,limit,offset)});
    if(method==='POST'&&p[1]==='submissions'&&p[2]&&p[3]==='review'){const out=d.idem(a,'creator.review',key(req),{id:p[2],input},sql=>({status:200,data:creator.review(a,p[2],input,sql)}));return json(out.data,out.status);}
    if(method==='POST'&&p[1]==='submissions'&&p[2]&&p[3]==='bindings'){const out=d.idem(a,'creator.binding.register',key(req),{id:p[2],input},sql=>({status:201,data:creator.registerBinding(a,p[2],input,sql)}));return json(out.data,out.status);}
    if(method==='GET'&&p[1]==='bindings'&&p[2]&&p[3]==='preview')return json(await creator.bindingPreview(a,p[2]));
    if(method==='POST'&&p[1]==='bindings'&&p[2]&&p[3]==='verify')return json(await creator.verifyBinding(a,p[2],key(req),input));
    if(method==='POST'&&p[1]==='bindings'&&p[2]&&p[3]==='quarantine'){const out=d.idem(a,'creator.binding.quarantine',key(req),{id:p[2],input},sql=>({status:200,data:creator.quarantineBinding(a,p[2],input,sql)}));return json(out.data,out.status);}
    throw new HttpError(404,'NOT_FOUND');
  }
  if(method==='POST'&&path==='pricing/quotes') {const input=await body(req);assertPublicProduct(input.productId);return json(await pricing.createQuote(a,input),201);}
  if(method==='POST'&&path==='digital/paid-checkouts') {
    const input=await body(req);if(typeof input.quoteId!=='string'||typeof input.email!=='string')throw new HttpError(422,'INVALID_CHECKOUT');assertPublicQuote(input.quoteId);
    return json(await paid.beginPaidCheckout(a,input.quoteId,input.email),201);
  }
  if(method==='POST'&&path==='physical/test-checkouts'){
    const input=await body(req);if(typeof input.quoteId!=='string'||typeof input.email!=='string')throw new HttpError(422,'INVALID_CHECKOUT');assertPublicQuote(input.quoteId);
    return json(await paid.beginPhysicalTestCheckout(a,input.quoteId,input.email),201);
  }
  if(method==='POST'&&path==='physical/checkouts'){
    const input=await body(req);if(typeof input.quoteId!=='string'||typeof input.email!=='string')throw new HttpError(422,'INVALID_CHECKOUT');assertPublicQuote(input.quoteId);
    return json(await paid.beginPhysicalCheckout(a,input.quoteId,input.email),201);
  }
  if(method==='GET'&&p[0]==='physical'&&['checkouts','test-checkouts'].includes(p[1])&&p[2]){
    const result=paid.checkoutStatus(a,p[2]);if(result.productKind!=='physical'||p[1]==='test-checkouts'&&result.checkoutMode!=='shopify_test')throw new HttpError(404,'NOT_FOUND');
    try{await paid.reconcileCheckout(p[2]);}catch(e){if(e instanceof HttpError)return json({...paid.checkoutStatus(a,p[2]),status:'needs_review',reconciliationError:e.code});throw e}
    return json(paid.checkoutStatus(a,p[2]));
  }
  if(method==='GET'&&p[0]==='digital'&&p[1]==='paid-checkouts'&&p[2]){
    if(paid.checkoutStatus(a,p[2]).productKind!=='digital')throw new HttpError(404,'NOT_FOUND');
    paid.checkoutStatus(a,p[2]);
    try{await paid.reconcileCheckout(p[2]);after(()=>paid.deliverOneReceipt());}catch{}
    return json(paid.checkoutStatus(a,p[2]));
  }
  if(method==='POST'&&path==='digital/purchase-claims/request'){
    const input=await body(req);if(typeof input.checkoutId==='string'&&typeof input.email==='string')paid.requestPurchaseProof(input.checkoutId,input.email);
    return json({message:'If this purchase matches, a fresh access link will be emailed.'},202);
  }
  if(method==='POST'&&path==='digital/purchase-claims/redeem'){
    const input=await body(req);const result=paid.redeemPurchaseProof(input.token);
    return json({checkoutId:result.checkoutId},200,{'Set-Cookie':`rg_paid_purchase=${result.access}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`});
  }
  if(method==='POST'&&path==='digital/free-claims') {
    const input=await body(req); if(typeof input.quoteId!=='string')throw new HttpError(422,'QUOTE_ID_REQUIRED');assertPublicQuote(input.quoteId);
    const quote=db().query('SELECT product_id FROM price_quotes WHERE id=?1',[input.quoteId]).rows[0];
    if(quote?.product_id===DUNE_PASS_ID)return json(claimDunePass(a,input.quoteId),201);
    return json(pricing.freeClaim(a,input.quoteId),201);
  }
  if(method==='GET'&&path==='digital/library') return json({items:[...pricing.digitalLibrary(a),...paid.paidLibrary(a,paidAccess(req)),...dunePassLibrary(a)]});
  if(method==='GET'&&p[0]==='digital'&&p[1]==='grants'&&p[2]&&p[3]==='download') return pricing.download(a,p[2]);
  if(method==='GET'&&p[0]==='digital'&&p[1]==='paid-grants'&&p[2]&&p[3]==='download')return paid.paidDownload(a,p[2],paidAccess(req));
  if(method==='GET'&&path==='finance/overview')return json(finance.financeOverview(a));
  if(method==='GET'&&path.startsWith('finance/')){
    const exports:Record<string,()=>string>={
      'finance/collectible-gas.csv':()=>finance.financeCollectibleGasCsv(a),
      'finance/member-contributions.csv':()=>finance.financeMemberContributionsCsv(a),
      'finance/events.csv':()=>finance.financeCsv(a),
      'finance/costs.csv':()=>finance.financeCostsCsv(a),
      'finance/cost-credits.csv':()=>finance.financeCostCreditsCsv(a),
      'finance/exceptions.csv':()=>finance.financeExceptionsCsv(a),
      'finance/policies.csv':()=>finance.financePoliciesCsv(a),
      'finance/statements.csv':()=>finance.financeStatementsCsv(a),
    };
    const generate=exports[path];
    if(generate)return new Response(generate(),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="commerce-${path.slice('finance/'.length)}"`,'Cache-Control':'no-store'}});
  }
  if(method==='POST'&&path==='finance/costs'){const input=await body(req);return financeWrite(req,a,'finance.cost',input,()=>finance.enterCost(a,input),201);}
  if(method==='POST'&&path==='finance/cost-credits'){const input=await body(req);return financeWrite(req,a,'finance.cost_credit',input,()=>finance.enterCostCredit(a,input),201);}
  if(method==='POST'&&p[0]==='finance'&&p[1]==='cost-credits'&&p[2]&&p[3]==='verify'){
    const input=await body(req);return financeWrite(req,a,'finance.cost_credit.verify',{id:p[2],input},()=>finance.verifyCostCredit(a,p[2],input.decision));
  }
  if(method==='POST'&&p[0]==='finance'&&p[1]==='checkouts'&&p[2]&&p[3]==='reconcile'){
    finance.requireFinancePreparer(a);return json(await paid.reconcileCheckout(p[2]));
  }
  if(method==='POST'&&p[0]==='finance'&&p[1]==='physical-orders'&&p[2]&&p[3]==='events'){
    const input=await body(req);return financeWrite(req,a,'finance.physical_order.event',{id:p[2],input},()=>finance.recordPhysicalOperation(a,p[2],input),201);
  }
  if(method==='POST'&&p[0]==='finance'&&p[1]==='checkouts'&&p[2]&&p[3]==='recover'){
    finance.requireFinancePreparer(a);if(!key(req)||key(req)!.length<8||key(req)!.length>128)throw new HttpError(400,'IDEMPOTENCY_KEY_REQUIRED');const input=await body(req);
    const payload={id:p[2],input};
    const prior=db().query('SELECT request_hash,status,response FROM idempotency WHERE actor_key=?1 AND operation=?2 AND idem_key=?3',[a.key,'finance.checkout.recover',key(req)]).rows[0];
    if(prior){if(prior.request_hash!==canonicalHash(payload))throw new HttpError(409,'IDEMPOTENCY_CONFLICT');return json(prior.response,prior.status);}
    const recovery=await paid.recoverCheckout(a,p[2],input);
    return financeWrite(req,a,'finance.checkout.recover',payload,()=>recovery);
  }
  if(method==='POST'&&p[0]==='finance'&&p[1]==='webhooks'&&p[2]&&p[3]==='replay')return financeWrite(req,a,'finance.webhook.replay',{id:p[2]},()=>paid.replayWebhook(a,p[2]));
  if(method==='POST'&&p[0]==='finance'&&p[1]==='costs'&&p[2]&&p[3]==='verify'){
    const input=await body(req);return financeWrite(req,a,'finance.cost.verify',{id:p[2],input},()=>finance.verifyCost(a,p[2],input.decision));
  }
  if(method==='POST'&&path==='finance/policies'){const input=await body(req);return financeWrite(req,a,'finance.policy',input,()=>finance.createPolicy(a,input),201);}
  if(method==='POST'&&path==='finance/statements'){const input=await body(req);return financeWrite(req,a,'finance.statement',input,()=>finance.prepareStatement(a,input),201);}
  if(method==='POST'&&p[0]==='finance'&&p[1]==='statements'&&p[2]&&p[3]==='approve')return financeWrite(req,a,'finance.statement.approve',{id:p[2]},()=>finance.approveStatement(a,p[2]));
  if(method==='POST'&&p[0]==='finance'&&p[1]==='statements'&&p[2]&&p[3]==='record-transfer'){
    const input=await body(req);return financeWrite(req,a,'finance.statement.transfer',{id:p[2],input},()=>finance.recordSettlementTransfer(a,p[2],input.paymentRef));
  }
  if(method==='POST'&&path==='finance/creator-allocations'){const input=await body(req);return financeWrite(req,a,'finance.creator',input,()=>finance.allocateCreator(a,input),201);}
  if(method==='POST'&&p[0]==='finance'&&p[1]==='creator-allocations'&&p[2]&&p[3]==='approve')return financeWrite(req,a,'finance.creator.approve',{id:p[2]},()=>finance.approveCreatorAllocation(a,p[2]));
  if(method==='POST'&&p[0]==='finance'&&p[1]==='creator-allocations'&&p[2]&&p[3]==='record-payment'){
    const input=await body(req);return financeWrite(req,a,'finance.creator.payment',{id:p[2],input},()=>finance.recordCreatorPayment(a,p[2],input.paymentRef));
  }
  if(appMode()==='preview'&&!(portalLogout&&(pricing.digitalPocEnabled()||dunePassEnabled()||creator.creatorEnabled()))) {
    if(method!=='GET')throw new HttpError(403,'PREVIEW_READ_ONLY');
    throw new HttpError(404,'PREVIEW_ONLY');
  }
  if(method==='POST'&&p.join('/')==='demo/session') {
    assertDemo(); const {persona}=await body(req);
    if(!['creator','other_creator','manager','buyer'].includes(persona)) throw new HttpError(422,'UNKNOWN_PERSONA');
    const userId=`demo_${persona}`; const raw=tx(sql=>{
      const session=createSession(sql,userId);
      d.audit(sql,{key:`demo:${persona}`,roles:[],scopes:[],kind:'user'},'demo.login',userId);
      return session;
    });
    return json({persona,userId},200,{'Set-Cookie':sessionCookie(raw)});
  }
  if(method==='POST'&&p.join('/')==='session/logout') {
    const raw=req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('rg_commerce_session='))?.slice('rg_commerce_session='.length);
    if(raw) db().query('UPDATE sessions SET revoked_at=CURRENT_TIMESTAMP WHERE token_hash=?1',[hash(raw)]);
    return json({ok:true},200,{'Set-Cookie':'rg_commerce_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'});
  }
  if(method==='GET'&&p.join('/')==='submissions') return json({items:await d.ownSubmissions(a)});
  if(method==='GET'&&p[0]==='submissions'&&p[1]) return json(await d.submission(a,p[1]));
  if(method==='GET'&&p.join('/')==='manage/review') return json({items:await d.reviewQueue(a)});
  if(method==='GET'&&p[0]==='operations'&&p[1]) return json(await d.operation(a,p[1]));
  if(method==='GET'&&p.join('/')==='me/library') return json({items:await d.library(a,guestAccess(req))});
  if(method==='GET'&&p[0]==='orders'&&p[1]) return json(await d.order(a,p[1],guestToken(req),guestAccess(req)));
  if(method==='GET'&&p[0]==='demo'&&p[1]==='receipts'&&p[2]) {
    assertDemo(); await d.order(a,p[2],guestToken(req),guestAccess(req));
    const r=db().query("SELECT payload FROM outbox WHERE kind='demo_receipt' AND json_extract(payload,'$.orderId')=?1 ORDER BY created_at DESC LIMIT 1",[p[2]]);
    if(!r.rowCount)throw new HttpError(404,'NOT_FOUND');
    return json({orderId:p[2],claimToken:r.rows[0].payload.claim});
  }
  if(method==='GET'&&p[0]==='carts'&&p[1]) {const c=await d.ownedCart(db(),a,p[1],guestToken(req));return json({id:c.id,lines:c.lines});}
  if(method==='POST'&&p.join('/')==='submissions') {
    const input=await body(req); const out=await d.idem(a,'submission.create',key(req),input,sql=>({status:201,data:d.createSubmission(sql,a,input)})); return json(out.data,out.status);
  }
  if(method==='PATCH'&&p[0]==='submissions'&&p[1]&&!p[2]) {
    const input=await body(req); const out=await d.idem(a,'submission.edit',key(req),{id:p[1],input},sql=>({status:200,data:d.editSubmission(sql,a,p[1],input)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p[0]==='submissions'&&p[1]&&p[2]==='submit') {
    const input=await body(req); const out=await d.idem(a,'submission.submit',key(req),{id:p[1],input},sql=>({status:200,data:d.submitSubmission(sql,a,p[1],input.expectedRevision)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p[0]==='submissions'&&p[1]&&p[2]==='reviews') {
    const input=await body(req); const out=await d.idem(a,'submission.review',key(req),{id:p[1],input},sql=>({status:200,data:d.reviewSubmission(sql,a,p[1],input)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p.join('/')==='publications/preview') { const input=await body(req); return json(await d.previewPublication(a,input.offeringId)); }
  if(method==='POST'&&p.join('/')==='publications') {
    const input=await body(req); const out=await d.idem(a,'publication.create',key(req),input,sql=>({status:202,data:d.publish(sql,a,input.offeringId,input.expectedRevision)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p.join('/')==='carts') {
    const input=await body(req); const out=await d.idem(a,'cart.create',key(req),input,sql=>({status:201,data:d.createCart(sql,a)}));
    const {cartToken,...safe}=out.data; return json(safe,out.status,{'Set-Cookie':guestCookie(cartToken)});
  }
  if(method==='PATCH'&&p[0]==='carts'&&p[1]) {
    const input=await body(req);if(Array.isArray(input.lines))for(const line of input.lines)assertPublicProduct(line?.productId);const out=await d.idem(a,'cart.update',key(req),{id:p[1],input},sql=>({status:200,data:d.updateCart(sql,a,p[1],guestToken(req),input.lines)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p.join('/')==='checkouts') {
    assertDemo(); const input=await body(req);if(typeof input.cartId==='string'){const cart=db().query('SELECT lines FROM carts WHERE id=?1',[input.cartId]).rows[0];if(cart)for(const line of cart.lines)assertPublicProduct(line.productId);}const out=await d.idem(a,'checkout.create',key(req),input,sql=>({status:201,data:d.checkout(sql,a,input.cartId,guestToken(req),input.email)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p[0]==='demo'&&p[1]==='orders'&&p[2]&&p[3]==='confirm') {
    assertDemo(); const out=await d.idem(a,'payment.demo_confirm',key(req),{orderId:p[2]},sql=>({status:200,data:d.confirmDemoPayment(sql,a,p[2],guestToken(req))})); return json(out.data,out.status);
  }
  if(method==='POST'&&p.join('/')==='purchase-claims/request') {
    assertDemo();
    const input=await body(req); if(typeof input.email==='string'&&typeof input.orderId==='string') await tx(sql=>{
      const r=sql.query("SELECT id FROM orders WHERE id=?1 AND lower(email)=lower(?2) AND status='paid'",[input.orderId,input.email]);
      if(r.rowCount){const raw=token(); sql.query("INSERT INTO claims(id,order_id,token_hash,expires_at) VALUES(?1,?2,?3,datetime(CURRENT_TIMESTAMP,'+1 day'))",[id('claim'),input.orderId,hash(raw)]); sql.query('INSERT INTO outbox(id,kind,payload) VALUES(?1,?2,?3)',[id('out'),'demo_receipt',JSON.stringify({orderId:input.orderId,email:input.email,claim:raw})]);}
    });
    return json({message:'If this order matches, a proof link will be sent.'},202);
  }
  if(method==='POST'&&p.join('/')==='purchase-claims/redeem') {
    assertDemo();
    const input=await body(req); if(typeof input.token!=='string') throw new HttpError(422,'TOKEN_REQUIRED');
    const out=await tx(sql=>d.redeemClaim(sql,input.token)); return json({orderId:out.orderId},200,{'Set-Cookie':`rg_commerce_claim=${out.guestToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`});
  }
  if(method==='POST'&&p[0]==='orders'&&p[1]&&p[2]==='refund-lines'&&p[3]) {
    assertDemo(); const input=await body(req); const out=await d.idem(a,'refund.demo_line',key(req),{orderId:p[1],lineId:p[3],reason:input.reason},sql=>({status:200,data:d.refundLine(sql,a,p[1],p[3],input.reason)})); return json(out.data,out.status);
  }
  if(method==='POST'&&p.join('/')==='entitlements/check') {
    if(a.kind!=='agent'||!a.scopes.includes('entitlements:read:project')) throw new HttpError(403,'SCOPE_REQUIRED');
    const input=await body(req); if(typeof input.orderId!=='string'||typeof input.capability!=='string') throw new HttpError(422,'INVALID_CHECK');
    const r=db().query("SELECT 1 FROM entitlements WHERE order_id=?1 AND capability=?2 AND status='active'",[input.orderId,input.capability]); return json({active:!!r.rowCount});
  }
  throw new HttpError(404,'NOT_FOUND');
}
async function handle(req:NextRequest,ctx:Ctx){ try{return await dispatch(req,ctx);}catch(e){if(e instanceof HttpError)return json({error:{code:e.code,message:e.message}},e.status); console.error('Commerce API error',e);return json({error:{code:'INTERNAL_ERROR',message:'Unexpected error'}},500);} }
export const GET=handle; export const POST=handle; export const PATCH=handle;

export const DELETE=handle;
