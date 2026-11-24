import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { db, migrate } from '../src/lib/db';
import { physicalTestCheckoutReadiness, physicalCheckoutReadiness } from '../src/lib/config';
import { createQuote, floorMinor } from '../src/lib/pricing';
import { physicalPrice } from '../src/lib/physical-price';
import { beginPhysicalCheckout, beginPhysicalTestCheckout, checkoutStatus, reconcileCheckout, recoverCheckout, requestPurchaseProof } from '../src/lib/paid-checkout';
import { canonicalHash, hash, type Actor } from '../src/lib/security';
import { approveStatement, enterCost, enterCostCredit, verifyCostCredit, financeExceptions, prepareStatement } from '../src/lib/finance';
import { GET as apiGet } from '../src/app/api/v1/[...path]/route';

const productId='gid://shopify/Product/15469758873732';
const variantId='gid://shopify/ProductVariant/987654321';
function ready(productionMinor=2000){
  // This suite runs after legacy settlement fixtures in the shared test DB.
  db().query("UPDATE settlement_policies SET fee_basis='net_product_sales_v1',minimum_fee_minor=0,reserve_bps=0 WHERE effective_from<=date('now')");
  db().query("INSERT INTO settlement_policies(id,effective_from,fee_bps,minimum_fee_minor,fee_mode,reserve_bps,approved_by,evidence_ref,fee_basis) SELECT 'policy-physical-test','2020-01-01',300,0,'floor',0,'test-approver','fixture-approved-policy','net_product_sales_v1' WHERE NOT EXISTS(SELECT 1 FROM settlement_policies WHERE effective_from<=date('now'))");
  vi.stubEnv('APP_MODE','preview');vi.stubEnv('ENABLE_PHYSICAL_TEST_CHECKOUT','true');vi.stubEnv('COMMERCE_CHECKOUT_MODE','shopify_test');
  vi.stubEnv('CATALOG_PROVIDER','shopify');vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');
  vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','storefront-token');vi.stubEnv('SHOPIFY_ADMIN_ACCESS_TOKEN','admin-token');vi.stubEnv('SHOPIFY_WEBHOOK_SECRET','webhook-secret');
  vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE',JSON.stringify({[productId]:{provider:'Printful polo',holdReference:'hold-123',shippingReference:'shipping-456'}}));
  const verifiedAt='2026-01-01 00:00:00',expiresAt='2030-01-01 00:00:00',source='Printful current quote',evidenceRef='printful-evidence-123',shippingEvidenceRef='shopify-shipping-456',verifiedBy='finance-preparer';
  const verificationHash=canonicalHash({productId,variantId,mode:'shopify_test',productionMinor,handlingMinor:0,paymentFeeBps:290,paymentFeeFixedMinor:30,buyerShippingVerified:1,source,evidenceRef,shippingEvidenceRef,verifiedBy,verifiedAt,expiresAt});
  db().query("INSERT INTO verified_variant_costs(variant_id,currency,production_minor,handling_minor,payment_fee_bps,payment_fee_fixed_minor,buyer_shipping_verified,source,verified_at,expires_at,product_id,checkout_mode,evidence_ref,shipping_evidence_ref,verified_by,verification_hash) VALUES(?1,'USD',?10,0,290,30,1,?2,?3,?4,?5,'shopify_test',?6,?7,?8,?9) ON CONFLICT(variant_id,checkout_mode) DO UPDATE SET production_minor=excluded.production_minor,handling_minor=0,payment_fee_bps=290,payment_fee_fixed_minor=30,buyer_shipping_verified=1,source=excluded.source,verified_at=excluded.verified_at,expires_at=excluded.expires_at,product_id=excluded.product_id,checkout_mode='shopify_test',evidence_ref=excluded.evidence_ref,shipping_evidence_ref=excluded.shipping_evidence_ref,verified_by=excluded.verified_by,verification_hash=excluded.verification_hash",[variantId,source,verifiedAt,expiresAt,productId,evidenceRef,shippingEvidenceRef,verifiedBy,verificationHash,productionMinor]);
}
function shopify(){
  let price='35.00',available=true,shipping=true,test=true,discount='0.00',status='OPEN',refunded='0.00',variant=variantId,checkoutId='',refunds:any[]=[];
  const suffix=String(Date.now())+String(Math.floor(Math.random()*100000));
  const draftId=`gid://shopify/DraftOrder/${suffix}`,orderId=`gid://shopify/Order/${suffix}`;
  const fetcher=vi.fn(async(_url:string,options:{body:string})=>{
    const {query,variables}=JSON.parse(options.body) as {query:string;variables:any};
    if(query.includes('query CommerceProduct'))return {ok:true,json:async()=>({data:{node:{id:productId,handle:'test-polo',title:'Test polo',productType:'Apparel',variants:{edges:[{node:{id:variantId,title:'Medium',availableForSale:available,price:{amount:price,currencyCode:'USD'}}}],pageInfo:{hasNextPage:false,endCursor:null}}}}})};
    if(query.includes('query CommerceVariant'))return {ok:true,json:async()=>({data:{node:{id:variantId,price,inventoryItem:{requiresShipping:shipping},product:{id:productId,status:'ACTIVE'}}}})};
    if(query.includes('mutation CommerceDraft')){checkoutId=variables.input.customAttributes[0].value;return {ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:draftId,invoiceUrl:'https://example.myshopify.com/invoices/test'},userErrors:[]}}})};}
    if(query.includes('query CommerceDraftRecovery'))return {ok:true,json:async()=>({data:{draftOrder:{id:draftId,status,email:'buyer@example.com',invoiceUrl:'https://example.myshopify.com/invoices/test',order:null,acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false,customAttributes:[{key:'rg_commerce_checkout_id',value:checkoutId}],lineItems:{nodes:[{quantity:1,requiresShipping:true,variant:{id:variantId},priceOverride:null,originalTotalSet:{shopMoney:{amount:price,currencyCode:'USD'}},discountedTotalSet:{shopMoney:{amount:(35-Number(discount)).toFixed(2),currencyCode:'USD'}},totalDiscountSet:{shopMoney:{amount:discount,currencyCode:'USD'}},appliedDiscount:Number(discount)>0?{valueType:'FIXED_AMOUNT',value:Number(discount),title:'RaidGuild Portal price'}:null}]}}}})};
    if(query.includes('query CommerceDraftStatus'))return {ok:true,json:async()=>({data:{draftOrder:{id:draftId,status,order:status==='OPEN'?null:{id:orderId,test,displayFinancialStatus:'PAID',email:'buyer@example.com',subtotalPriceSet:{shopMoney:{amount:(35-Number(discount)).toFixed(2),currencyCode:'USD'}},totalShippingPriceSet:{shopMoney:{amount:'5.00',currencyCode:'USD'}},totalDiscountsSet:{shopMoney:{amount:discount,currencyCode:'USD'}},totalPriceSet:{shopMoney:{amount:(43-Number(discount)).toFixed(2),currencyCode:'USD'}},totalReceivedSet:{shopMoney:{amount:(43-Number(discount)).toFixed(2),currencyCode:'USD'}},totalRefundedSet:{shopMoney:{amount:refunded,currencyCode:'USD'}},totalTaxSet:{shopMoney:{amount:'3.00',currencyCode:'USD'}},currentTotalTaxSet:{shopMoney:{amount:'3.00',currencyCode:'USD'}},refunds,fulfillments:[],cancelledAt:null,displayFulfillmentStatus:'UNFULFILLED',lineItems:{nodes:[{id:`gid://shopify/LineItem/${suffix}`,quantity:1,requiresShipping:shipping,variant:{id:variant},originalTotalSet:{shopMoney:{amount:'35.00',currencyCode:'USD'}},discountedTotalSet:{shopMoney:{amount:(35-Number(discount)).toFixed(2),currencyCode:'USD'}},totalDiscountSet:{shopMoney:{amount:discount,currencyCode:'USD'}}}]},transactionsCount:{count:1},transactions:[{id:`gid://shopify/OrderTransaction/${suffix}`,kind:'SALE',status:'SUCCESS',gateway:'bogus',amountSet:{shopMoney:{amount:(43-Number(discount)).toFixed(2),currencyCode:'USD'}}}]}}}})};
    throw Error('unexpected request '+query);
  });
  vi.stubGlobal('fetch',fetcher);
  return {setPrice:(x:string)=>{price=x},setAvailable:(x:boolean)=>{available=x},setShipping:(x:boolean)=>{shipping=x},setTest:(x:boolean)=>{test=x},setDiscount:(x:string)=>{discount=x},setStatus:(x:string)=>{status=x},setRefunded:(x:string)=>{refunded=x},setRefunds:(x:any[])=>{refunds=x},lineId:`gid://shopify/LineItem/${suffix}`,setVariant:(x:string)=>{variant=x},fetcher};
}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
describe('physical test checkout',()=>{
  it('settles only live events and costs, net of buyer shipping refunds',()=>{
    const original=process.env.SQLITE_PATH,temp=`/tmp/rg-physical-settlement-${randomUUID()}.sqlite`;
    db().end();process.env.SQLITE_PATH=temp;
    try{
      migrate();
      const start=new Date().toISOString().slice(0,7)+'-01',end=new Date(Date.UTC(Number(start.slice(0,4)),Number(start.slice(5,7)),0)).toISOString().slice(0,10);
      db().query("INSERT INTO settlement_policies(id,effective_from,fee_bps,minimum_fee_minor,fee_mode,reserve_bps,approved_by,evidence_ref,fee_basis) VALUES('policy-live',?1,300,0,'floor',0,'approver','signed-agreement','net_product_sales_v1')",[start]);
      for(const mode of ['live','shopify_test']){
        db().query("INSERT INTO price_quotes(id,actor_key,product_id,variant_id,currency,base_minor,discount_bps,final_minor,status,snapshot,expires_at) VALUES(?1,'guest:test','product','variant','USD',10000,0,10000,'ready_paid','{}',datetime('now','+1 day'))",[`quote-${mode}`]);
        db().query("INSERT INTO checkout_attempts(id,quote_id,actor_key,email,product_id,asset_sha256,variant_id,amount_minor,currency,product_kind,checkout_mode,supplier_status,status) VALUES(?1,?2,'guest:test','buyer@example.com','product','not-applicable:physical','variant',10000,'USD','physical',?3,'ordered','paid')",[`checkout-${mode}`,`quote-${mode}`,mode]);
        db().query("INSERT INTO commerce_financial_events(id,source_key,checkout_id,kind,amount_minor,currency,source) VALUES(?1,?1,?2,'sale',?3,'USD','shopify')",[`sale-${mode}`,`checkout-${mode}`,mode==='live'?10000:99900]);
      }
      for(const [key,kind,amount] of [['ship','buyer_shipping_collected',1000],['ship-refund','buyer_shipping_refunded',-300],['product-refund','refund',-2000]] as const)db().query("INSERT INTO commerce_financial_events(id,source_key,checkout_id,kind,amount_minor,currency,source) VALUES(?1,?1,'checkout-live',?2,?3,'USD','shopify')",[key,kind,amount]);
      for(const [category,amount] of [['production',200],['shipping',150],['payment_fee',50]] as const)db().query("INSERT INTO commerce_costs(id,source_key,checkout_id,category,amount_minor,currency,evidence_ref,status,entered_by,verified_by,effective_on,checkout_mode) VALUES(?1,?1,'checkout-live',?2,?3,'USD','invoice','verified','preparer','approver',?4,'live')",[`cost-${category}`,category,amount,start]);
      db().query("INSERT INTO commerce_costs(id,source_key,checkout_id,category,amount_minor,currency,evidence_ref,status,entered_by,verified_by,effective_on,checkout_mode) VALUES('cost-test','cost-test','checkout-shopify_test','production',5000,'USD','test','verified','preparer','approver',?1,'shopify_test')",[start]);
      const actor:Actor={kind:'user',key:'user:preparer',userId:'preparer',roles:['finance_preparer'],scopes:[]};
      const statement=prepareStatement(actor,{periodStart:start,periodEnd:end});
      expect(statement.snapshot.totals).toMatchObject({productSalesMinor:10000,productRefundsMinor:-2000,buyerShippingCollectedMinor:700,buyerShippingRefundedMinor:-300,verifiedCostsMinor:400,adminFeeMinor:240,payableMinor:8060});
      expect(statement.snapshot.exceptions).toEqual([]);
      expect(statement.snapshot.eventIds).toHaveLength(4);
      const approver:Actor={kind:'user',key:'user:approver',userId:'approver',roles:['finance_approver'],scopes:[]};
      const credit=enterCostCredit(actor,{originalCostId:'cost-production',sourceKey:'supplier-refund-1',amountMinor:100,evidenceRef:'supplier-credit-note-1'});
      expect(credit).toMatchObject({status:'unverified',checkoutMode:'live'});
      expect(()=>enterCost(actor,{sourceKey:'supplier-refund-1',checkoutId:'checkout-live',category:'other',amountMinor:10,evidenceRef:'duplicate-economic-source'})).toThrowError(expect.objectContaining({code:'COST_SOURCE_EXISTS'}));
      expect(()=>db().query("INSERT INTO commerce_costs(id,source_key,checkout_id,category,amount_minor,currency,evidence_ref,entered_by,checkout_mode) VALUES('duplicate-direct','supplier-refund-1','checkout-live','other',10,'USD','direct','preparer','live')")).toThrowError(/COST_SOURCE_EXISTS/);
      expect(()=>enterCostCredit(actor,{originalCostId:'cost-production',sourceKey:'supplier-refund-1',amountMinor:100,evidenceRef:'duplicate'})).toThrowError(expect.objectContaining({code:'COST_SOURCE_EXISTS'}));
      expect(()=>enterCostCredit(actor,{originalCostId:'cost-production',sourceKey:'supplier-refund-2',amountMinor:150,evidenceRef:'too much'})).toThrowError(expect.objectContaining({code:'CREDIT_EXCEEDS_ORIGINAL_COST'}));
      expect(prepareStatement(actor,{periodStart:start,periodEnd:end}).snapshot.exceptions).toContainEqual({code:'COST_CREDIT_UNVERIFIED'});
      expect(()=>verifyCostCredit({...actor,roles:['finance_approver']},credit.id,'verified')).toThrowError(expect.objectContaining({code:'SELF_APPROVAL'}));
      const nextStart=new Date(Date.UTC(Number(start.slice(0,4)),Number(start.slice(5,7)),1)).toISOString().slice(0,10);
      const nextEnd=new Date(Date.UTC(Number(nextStart.slice(0,4)),Number(nextStart.slice(5,7)),0)).toISOString().slice(0,10);
      db().query("INSERT INTO settlement_statements(id,period_start,period_end,policy_id,version,status,snapshot,prepared_by) VALUES('future-closed',?1,?2,'policy-live',1,'approved','{}','preparer')",[nextStart,nextEnd]);
      expect(verifyCostCredit(approver,credit.id,'verified').effectiveOn).toBe(db().query("SELECT date('now') today").rows[0].today);
      db().query("DELETE FROM settlement_statements WHERE id='future-closed'");
      const testCredit=enterCostCredit(actor,{originalCostId:'cost-test',sourceKey:'supplier-test-refund',amountMinor:100,evidenceRef:'test-provider-credit'});
      expect(testCredit.checkoutMode).toBe('shopify_test');
      verifyCostCredit(approver,testCredit.id,'verified');
      const credited=prepareStatement(actor,{periodStart:start,periodEnd:end});
      expect(credited.snapshot.totals).toMatchObject({verifiedCostsMinor:300,payableMinor:8160});
      expect(credited.snapshot.creditIds).toEqual([credit.id]);
      db().query("UPDATE checkout_attempts SET shopify_order_id='gid://shopify/Order/123456' WHERE id='checkout-shopify_test'");
      db().query("INSERT INTO shopify_webhook_inbox(delivery_id,topic,shop_domain,payload,status) VALUES('test-webhook','orders/paid','example.myshopify.com',?1,'needs_review')",[{order_id:123456}]);
      expect(prepareStatement(actor,{periodStart:start,periodEnd:end}).snapshot.exceptions.some((x:{code:string})=>x.code==='WEBHOOK_NEEDS_REVIEW')).toBe(false);
      db().query("INSERT INTO shopify_webhook_inbox(delivery_id,topic,shop_domain,payload,status) VALUES('unknown-webhook','orders/paid','example.myshopify.com',?1,'needs_review')",[{order_id:999999}]);
      expect(prepareStatement(actor,{periodStart:start,periodEnd:end}).snapshot.exceptions).toContainEqual({webhookId:'unknown-webhook',code:'WEBHOOK_NEEDS_REVIEW'});
      db().query("UPDATE shopify_webhook_inbox SET status='processed' WHERE delivery_id='unknown-webhook'");
      approveStatement(approver,prepareStatement(actor,{periodStart:start,periodEnd:end}).id);
      const late=enterCostCredit(actor,{originalCostId:'cost-production',sourceKey:'supplier-refund-3',amountMinor:50,evidenceRef:'later-credit-note'});
      const verifiedLate=verifyCostCredit(approver,late.id,'verified');
      expect(verifiedLate.effectiveOn).toBe(nextStart);
      expect(prepareStatement(actor,{periodStart:nextStart,periodEnd:nextEnd}).snapshot.totals).toMatchObject({verifiedCostsMinor:-50,payableMinor:50});
      db().query("UPDATE checkout_attempts SET checkout_mode='unknown' WHERE id='checkout-shopify_test'");
      const unknown=prepareStatement(actor,{periodStart:start,periodEnd:end});
      expect(unknown.snapshot.totals).toMatchObject({productSalesMinor:10000,verifiedCostsMinor:300});
      expect(unknown.snapshot.exceptions).toContainEqual({code:'UNCLASSIFIED_CHECKOUT_EVENT'});
    }finally{db().end();process.env.SQLITE_PATH=original;for(const suffix of ['','-wal','-shm'])rmSync(temp+suffix,{force:true});}
  });
  it('uses zero admin fee only for an isolated test-mode database without an approved policy',()=>{
    const original=process.env.SQLITE_PATH,temp=`/tmp/rg-physical-no-policy-${randomUUID()}.sqlite`;
    db().end();process.env.SQLITE_PATH=temp;
    try{
      migrate();
      const verifiedAt='2026-01-01 00:00:00',expiresAt='2030-01-01 00:00:00',source='test source',evidenceRef='test cost evidence',shippingEvidenceRef='test shipping evidence',verifiedBy='test preparer';
      const verificationHash=canonicalHash({productId,variantId,mode:'shopify_test',productionMinor:3000,handlingMinor:0,paymentFeeBps:290,paymentFeeFixedMinor:30,buyerShippingVerified:1,source,evidenceRef,shippingEvidenceRef,verifiedBy,verifiedAt,expiresAt});
      db().query("INSERT INTO verified_variant_costs(variant_id,currency,production_minor,handling_minor,payment_fee_bps,payment_fee_fixed_minor,buyer_shipping_verified,source,verified_at,expires_at,product_id,checkout_mode,evidence_ref,shipping_evidence_ref,verified_by,verification_hash) VALUES(?1,'USD',3000,0,290,30,1,?2,?3,?4,?5,'shopify_test',?6,?7,?8,?9)",[variantId,source,verifiedAt,expiresAt,productId,evidenceRef,shippingEvidenceRef,verifiedBy,verificationHash]);
      const guest:Actor={kind:'guest',key:'guest:isolated',roles:[],scopes:[]};
      expect(physicalPrice(guest,productId,variantId,3500,'shopify_test')).toMatchObject({status:'ready_physical_test',finalMinor:3500});
      expect(physicalPrice({...guest,kind:'user',portalAuthenticated:true,portalMember:true},productId,variantId,3500,'shopify_test')).toMatchObject({finalMinor:floorMinor(3000,0,290,30),floorApplied:true});
      expect(physicalPrice(guest,productId,variantId,3500,'live')).toMatchObject({status:'ready_physical_live',finalMinor:3500,discountMinor:0});
    }finally{db().end();process.env.SQLITE_PATH=original;for(const suffix of ['','-wal','-shm'])rmSync(temp+suffix,{force:true});}
  });
  it('keeps the supplier production hold and Shopify test-mode gates, without requiring shipping evidence',()=>{
    ready();vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE','{}');
    expect(physicalTestCheckoutReadiness(productId)).toContain('PROVIDER_HOLD_UNVERIFIED');
    vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE',JSON.stringify({[productId]:{provider:'Printful polo',holdReference:'hold-123'}}));
    expect(physicalTestCheckoutReadiness(productId)).toEqual([]);
    vi.stubEnv('COMMERCE_CHECKOUT_MODE','live');
    expect(physicalTestCheckoutReadiness(productId)).toContain('PHYSICAL_TEST_MODE_REQUIRED');
  });
  it('quotes retail for guests and Portal buyers when cost evidence is missing or stale',async()=>{
    ready();shopify();
    const guest:Actor={kind:'guest',key:`guest:${randomUUID()}`,roles:[],scopes:[]};
    const portal:Actor={kind:'user',key:`user:${randomUUID()}`,userId:randomUUID(),roles:[],scopes:[],portalAuthenticated:true,portalMember:false};
    db().query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[portal.userId,'Portal buyer']);
    expect(await createQuote(portal,{productId,variantId,checkoutIntent:'shopify_test'})).toMatchObject({status:'ready_physical_test',discountBps:250,discountMinor:87,finalMinor:3413,tier:'portal'});
    db().query('UPDATE verified_variant_costs SET expires_at=?2 WHERE variant_id=?1',[variantId,'2020-01-01 00:00:00']);
    expect(await createQuote(guest,{productId,variantId,checkoutIntent:'shopify_test'})).toMatchObject({status:'ready_physical_test',discountBps:0,discountMinor:0,finalMinor:3500});
    expect(await createQuote(portal,{productId,variantId,checkoutIntent:'shopify_test'})).toMatchObject({status:'ready_physical_test',discountBps:0,discountMinor:0,finalMinor:3500,tier:'portal'});
  });
  it('reaches a paid Shopify test order at retail without cost or shipping evidence, while flagging finance',async()=>{
    ready();const api=shopify();
    vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE',JSON.stringify({[productId]:{provider:'Printful polo',holdReference:'hold-123'}}));
    db().query('DELETE FROM verified_variant_costs WHERE variant_id=?1',[variantId]);
    const member:Actor={kind:'user',key:`user:${randomUUID()}`,userId:randomUUID(),roles:[],scopes:[],portalAuthenticated:true,portalMember:true};
    db().query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[member.userId,'Retail test buyer']);
    const quote=await createQuote(member,{productId,variantId,checkoutIntent:'shopify_test'});
    expect(quote).toMatchObject({status:'ready_physical_test',tier:'member',discountBps:0,discountMinor:0,finalMinor:3500});
    const checkout=await beginPhysicalTestCheckout(member,quote.id,'buyer@example.com');
    const draft=api.fetcher.mock.calls.find(call=>JSON.parse(call[1].body).query.includes('mutation CommerceDraft'))!;
    expect(JSON.parse(draft[1].body).variables.input.lineItems).toEqual([{variantId,quantity:1}]);
    api.setStatus('COMPLETED');expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(financeExceptions()).toEqual(expect.arrayContaining([{checkout_id:checkout.id,code:'SUPPLIER_COST_UNVERIFIED'},{checkout_id:checkout.id,code:'BUYER_SHIPPING_UNVERIFIED'}]));
  });
  it('caps a member discount at the verified cost floor',async()=>{
    ready(3000);shopify();
    const member:Actor={kind:'user',key:`user:${randomUUID()}`,userId:randomUUID(),roles:[],scopes:[],portalAuthenticated:true,portalMember:true};
    db().query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[member.userId,'Member floor buyer']);
    const floor=floorMinor(3000,0,590,30);
    expect(await createQuote(member,{productId,variantId,checkoutIntent:'shopify_test'})).toMatchObject({status:'ready_physical_test',baseMinor:3500,finalMinor:floor,discountMinor:3500-floor,floorApplied:true});
  });
  it('quotes full retail and rechecks availability and Admin price before one draft',async()=>{
    ready();const api=shopify(),owner:Actor={kind:'guest',key:`guest:${randomUUID()}`,roles:[],scopes:[]};
    const quote=await createQuote(owner,{productId,variantId,checkoutIntent:'shopify_test'});
    expect(quote).toMatchObject({status:'ready_physical_test',finalMinor:3500,discountBps:0,simulation:true});
    api.setAvailable(false);
    await expect(beginPhysicalTestCheckout(owner,quote.id,'buyer@example.com')).rejects.toMatchObject({code:'PHYSICAL_CATALOG_CHANGED'});
    api.setAvailable(true);api.setPrice('36.00');
    await expect(beginPhysicalTestCheckout(owner,quote.id,'buyer@example.com')).rejects.toMatchObject({code:'PHYSICAL_CATALOG_CHANGED'});
    api.setPrice('35.00');const checkout=await beginPhysicalTestCheckout(owner,quote.id,'buyer@example.com');
    expect((await beginPhysicalTestCheckout(owner,quote.id,'buyer@example.com')).id).toBe(checkout.id);
    const drafts=api.fetcher.mock.calls.filter(call=>JSON.parse(call[1].body).query.includes('mutation CommerceDraft'));
    expect(drafts).toHaveLength(1);
    const draftInput=JSON.parse(drafts[0][1].body).variables.input;
    expect(draftInput.lineItems).toEqual([{variantId,quantity:1}]);
    expect(draftInput).toMatchObject({acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false});
    expect(draftInput.shippingLine).toBeUndefined();
    expect(draftInput.shippingAddress).toBeUndefined();
    expect(()=>checkoutStatus({...owner,key:'guest:other'},checkout.id)).toThrowError(expect.objectContaining({code:'NOT_FOUND'}));
  });
  it('books shipping and tax separately, never grants a PDF, rejects real orders and discounts',async()=>{
    ready();const api=shopify(),anonymous=randomUUID(),owner:Actor={kind:'guest',key:`guest:${hash(anonymous)}`,roles:[],scopes:[]};
    const quote=await createQuote(owner,{productId,variantId,checkoutIntent:'shopify_test'});
    const checkout=await beginPhysicalTestCheckout(owner,quote.id,'buyer@example.com');api.setStatus('COMPLETED');api.setTest(false);
    await expect(reconcileCheckout(checkout.id)).rejects.toMatchObject({code:'EXPECTED_TEST_ORDER'});
    api.setTest(true);api.setDiscount('1.00');
    await expect(reconcileCheckout(checkout.id)).rejects.toMatchObject({code:'ORDER_LINE_MISMATCH'});
    api.setDiscount('0.00');api.setVariant('gid://shopify/ProductVariant/999');
    await expect(reconcileCheckout(checkout.id)).rejects.toMatchObject({code:'ORDER_LINE_MISMATCH'});
    api.setVariant(variantId);expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(checkoutStatus(owner,checkout.id)).toMatchObject({checkoutMode:'shopify_test',shippingMinor:500,taxMinor:300});
    expect(db().query('SELECT kind,amount_minor FROM commerce_financial_events WHERE checkout_id=?1',[checkout.id]).rows.map(x=>[x.kind,x.amount_minor]).sort()).toEqual([['buyer_shipping_collected',500],['sale',3500],['sales_tax_collected',300]].sort());
    expect(db().query('SELECT 1 FROM paid_digital_grants WHERE checkout_id=?1',[checkout.id]).rowCount).toBe(0);
    requestPurchaseProof(checkout.id,'buyer@example.com');
    expect(db().query('SELECT 1 FROM purchase_claims WHERE checkout_id=?1',[checkout.id]).rowCount).toBe(0);
    api.setRefunded('5.00');
    const result=await apiGet(new NextRequest(`https://commerce.example.com/api/v1/physical/test-checkouts/${checkout.id}`,{headers:{cookie:`rg_commerce_anonymous=${anonymous}`}}),{params:Promise.resolve({path:['physical','test-checkouts',checkout.id]})});
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({status:'needs_review',reconciliationError:'REFUND_TOTAL_MISMATCH'});
    expect(checkoutStatus(owner,checkout.id).status).toBe('needs_review');
  });
  it('applies the member tier as a Shopify line discount and books the net sale once',async()=>{
    ready();const api=shopify();api.setDiscount('8.75');
    const member:Actor={kind:'user',key:`user:${randomUUID()}`,userId:randomUUID(),roles:[],scopes:[],portalAuthenticated:true,portalMember:true};
    db().query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[member.userId,'Member buyer']);
    db().query("INSERT INTO sessions(token_hash,user_id,expires_at,portal_authenticated_until,portal_member_until) VALUES(?1,?2,datetime(CURRENT_TIMESTAMP,'+1 hour'),datetime(CURRENT_TIMESTAMP,'+1 hour'),datetime(CURRENT_TIMESTAMP,'+1 hour'))",[hash(randomUUID()),member.userId]);
    const quote=await createQuote(member,{productId,variantId,checkoutIntent:'shopify_test'});
    expect(quote).toMatchObject({status:'ready_physical_test',baseMinor:3500,discountBps:2500,discountMinor:875,finalMinor:2625,tier:'member'});
    const checkout=await beginPhysicalTestCheckout(member,quote.id,'buyer@example.com');
    const draft=api.fetcher.mock.calls.find(call=>JSON.parse(call[1].body).query.includes('mutation CommerceDraft'))!;
    expect(JSON.parse(draft[1].body).variables.input.lineItems[0]).toMatchObject({variantId,quantity:1,appliedDiscount:{valueType:'FIXED_AMOUNT',value:8.75}});
    api.setStatus('COMPLETED');expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    await reconcileCheckout(checkout.id);
    expect(db().query("SELECT kind,amount_minor FROM commerce_financial_events WHERE checkout_id=?1 ORDER BY kind",[checkout.id]).rows).toEqual([{kind:'buyer_shipping_collected',amount_minor:500},{kind:'sale',amount_minor:2625},{kind:'sales_tax_collected',amount_minor:300}]);
  });

  it('opens a live retail checkout without a test hold and rejects test-payment readback',async()=>{
    ready();const api=shopify(),buyer:Actor={kind:'guest',key:`guest:${randomUUID()}`,roles:[],scopes:[]};
    vi.stubEnv('COMMERCE_CHECKOUT_MODE','live');vi.stubEnv('ENABLE_PHYSICAL_LIVE_CHECKOUT','false');
    vi.stubEnv('PHYSICAL_LIVE_PRODUCT_EVIDENCE',JSON.stringify({[productId]:{provider:'Printful',shippingReference:'live-shipping-2026'}}));
    expect(physicalCheckoutReadiness(productId)).toContain('PHYSICAL_LIVE_CHECKOUT_FLAG_OFF');
    vi.stubEnv('ENABLE_PHYSICAL_LIVE_CHECKOUT','true');vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE','{}');
    expect(physicalCheckoutReadiness(productId)).toEqual([]);
    const quote=await createQuote(buyer,{productId,variantId,checkoutIntent:'live'});
    expect(quote).toMatchObject({status:'ready_physical_live',finalMinor:3500,discountMinor:0,simulation:false});
    await expect(beginPhysicalTestCheckout(buyer,quote.id,'buyer@example.com')).rejects.toMatchObject({code:'QUOTE_NOT_FOUND'});
    const checkout=await beginPhysicalCheckout(buyer,quote.id,'buyer@example.com');api.setStatus('COMPLETED');
    await expect(reconcileCheckout(checkout.id)).rejects.toMatchObject({code:'UNEXPECTED_TEST_ORDER'});
    api.setTest(false);expect(await reconcileCheckout(checkout.id)).toMatchObject({status:'paid'});
    expect(checkoutStatus(buyer,checkout.id)).toMatchObject({checkoutMode:'live',shippingMinor:500,supplierStatus:'unsubmitted'});
    expect(db().query("SELECT kind,amount_minor FROM commerce_financial_events WHERE checkout_id=?1 ORDER BY kind",[checkout.id]).rows).toEqual([{kind:'buyer_shipping_collected',amount_minor:500},{kind:'sale',amount_minor:3500},{kind:'sales_tax_collected',amount_minor:300}]);
  });
  it('records itemized live product, shipping, and tax refunds once and quarantines unknown adjustments',async()=>{
    ready();const api=shopify(),buyer:Actor={kind:'guest',key:`guest:${randomUUID()}`,roles:[],scopes:[]};
    vi.stubEnv('COMMERCE_CHECKOUT_MODE','live');vi.stubEnv('ENABLE_PHYSICAL_LIVE_CHECKOUT','true');
    vi.stubEnv('PHYSICAL_LIVE_PRODUCT_EVIDENCE',JSON.stringify({[productId]:{provider:'Printful',shippingReference:'live-shipping-2026'}}));
    const quote=await createQuote(buyer,{productId,variantId,checkoutIntent:'live'}),checkout=await beginPhysicalCheckout(buyer,quote.id,'buyer@example.com');
    api.setStatus('COMPLETED');api.setTest(false);
    const bag=(amount:string)=>({shopMoney:{amount,currencyCode:'USD'}});
    const refund={id:'gid://shopify/Refund/123456',refundLineItems:{nodes:[{id:'rli',quantity:1,lineItem:{id:api.lineId},subtotalSet:bag('2.00'),totalTaxSet:bag('0.20')}],pageInfo:{hasNextPage:false}},refundShippingLines:{nodes:[{id:'rsl',subtotalAmountSet:bag('1.00'),taxAmountSet:bag('0.10')}],pageInfo:{hasNextPage:false}},orderAdjustments:{nodes:[],pageInfo:{hasNextPage:false}},transactions:{nodes:[{id:'txn',kind:'REFUND',status:'SUCCESS',gateway:'shopify_payments',amountSet:bag('3.30')}],pageInfo:{hasNextPage:false}}};
    api.setRefunded('3.30');api.setRefunds([refund]);
    expect(await reconcileCheckout(checkout.id)).toMatchObject({status:'paid'});
    await reconcileCheckout(checkout.id);
    expect(checkoutStatus(buyer,checkout.id)).toMatchObject({refundedMinor:330,refundedShippingMinor:100});
    expect(db().query("SELECT kind,amount_minor FROM commerce_financial_events WHERE checkout_id=?1 AND amount_minor<0 ORDER BY kind",[checkout.id]).rows).toEqual([{kind:'buyer_shipping_refunded',amount_minor:-100},{kind:'refund',amount_minor:-200},{kind:'sales_tax_refunded',amount_minor:-30}]);
    expect(db().query('SELECT count(*) n FROM physical_refund_movements WHERE checkout_id=?1',[checkout.id]).rows[0].n).toBe(1);
    api.setRefunds([{...refund,orderAdjustments:{nodes:[{id:'adjust',amountSet:bag('0.01')}],pageInfo:{hasNextPage:false}}}]);
    await expect(reconcileCheckout(checkout.id)).rejects.toMatchObject({code:'REFUND_ADJUSTMENT_NEEDS_REVIEW'});
    expect(db().query('SELECT count(*) n FROM physical_refund_movements WHERE checkout_id=?1',[checkout.id]).rows[0].n).toBe(1);
  });
  it('keeps a failed discounted draft private when cost or Portal eligibility changes before recovery',async()=>{
    ready();const api=shopify();
    const member:Actor={kind:'user',key:`user:${randomUUID()}`,userId:randomUUID(),roles:[],scopes:[],portalAuthenticated:true,portalMember:true};
    db().query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[member.userId,'Recovery buyer']);
    db().query("INSERT INTO sessions(token_hash,user_id,expires_at,portal_authenticated_until,portal_member_until) VALUES(?1,?2,datetime(CURRENT_TIMESTAMP,'+1 hour'),datetime(CURRENT_TIMESTAMP,'+1 hour'),datetime(CURRENT_TIMESTAMP,'+1 hour'))",[hash(randomUUID()),member.userId]);
    const quote=await createQuote(member,{productId,variantId,checkoutIntent:'shopify_test'});
    await expect(beginPhysicalTestCheckout(member,quote.id,'buyer@example.com')).rejects.toMatchObject({code:'DRAFT_RECOVERY_MISMATCH'});
    const attempt=db().query('SELECT id,shopify_draft_id,status FROM checkout_attempts WHERE quote_id=?1',[quote.id]).rows[0];
    expect(attempt).toMatchObject({status:'needs_review'});expect(attempt.shopify_draft_id).toMatch(/^gid:\/\/shopify\/DraftOrder\//);
    const preparer:Actor={kind:'user',key:'user:finance',userId:'finance_prep',roles:['finance_preparer'],scopes:[]};
    api.setDiscount('8.75');
    db().query("UPDATE verified_variant_costs SET expires_at='2020-01-01 00:00:00' WHERE variant_id=?1",[variantId]);
    await expect(recoverCheckout(preparer,attempt.id,{action:'bind_draft',draftId:attempt.shopify_draft_id})).rejects.toMatchObject({code:'PHYSICAL_PRICE_CHANGED'});
    ready();
    db().query("UPDATE sessions SET portal_member_until='2020-01-01 00:00:00' WHERE user_id=?1",[member.userId]);
    await expect(recoverCheckout(preparer,attempt.id,{action:'bind_draft',draftId:attempt.shopify_draft_id})).rejects.toMatchObject({code:'PHYSICAL_PRICE_CHANGED'});
    expect(db().query('SELECT invoice_url,status FROM checkout_attempts WHERE id=?1',[attempt.id]).rows[0]).toEqual({invoice_url:null,status:'needs_review'});
  });
});
