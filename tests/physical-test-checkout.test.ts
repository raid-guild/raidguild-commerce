import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { db } from '../src/lib/db';
import { physicalTestCheckoutReadiness } from '../src/lib/config';
import { createQuote } from '../src/lib/pricing';
import { beginPhysicalTestCheckout, checkoutStatus, reconcileCheckout, requestPurchaseProof } from '../src/lib/paid-checkout';
import { hash, type Actor } from '../src/lib/security';
import { GET as apiGet } from '../src/app/api/v1/[...path]/route';

const productId='gid://shopify/Product/15469758873732';
const variantId='gid://shopify/ProductVariant/987654321';
function ready(){
  vi.stubEnv('APP_MODE','preview');vi.stubEnv('ENABLE_PHYSICAL_TEST_CHECKOUT','true');vi.stubEnv('COMMERCE_CHECKOUT_MODE','shopify_test');
  vi.stubEnv('CATALOG_PROVIDER','shopify');vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');
  vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','storefront-token');vi.stubEnv('SHOPIFY_ADMIN_ACCESS_TOKEN','admin-token');vi.stubEnv('SHOPIFY_WEBHOOK_SECRET','webhook-secret');
  vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE',JSON.stringify({[productId]:{provider:'Printful polo',holdReference:'hold-123',shippingReference:'shipping-456'}}));
}
function shopify(){
  let price='35.00',available=true,shipping=true,test=true,discount='0.00',status='OPEN',refunded='0.00',variant=variantId;
  const suffix=String(Date.now())+String(Math.floor(Math.random()*100000));
  const draftId=`gid://shopify/DraftOrder/${suffix}`,orderId=`gid://shopify/Order/${suffix}`;
  const fetcher=vi.fn(async(_url:string,options:{body:string})=>{
    const {query,variables}=JSON.parse(options.body) as {query:string;variables:any};
    if(query.includes('query CommerceProduct'))return {ok:true,json:async()=>({data:{node:{id:productId,handle:'test-polo',title:'Test polo',productType:'Apparel',variants:{edges:[{node:{id:variantId,title:'Medium',availableForSale:available,price:{amount:price,currencyCode:'USD'}}}],pageInfo:{hasNextPage:false,endCursor:null}}}}})};
    if(query.includes('query CommerceVariant'))return {ok:true,json:async()=>({data:{node:{id:variantId,price,inventoryItem:{requiresShipping:shipping},product:{id:productId,status:'ACTIVE'}}}})};
    if(query.includes('mutation CommerceDraft'))return {ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:draftId,invoiceUrl:'https://example.myshopify.com/invoices/test'},userErrors:[]}}})};
    if(query.includes('query CommerceDraftStatus'))return {ok:true,json:async()=>({data:{draftOrder:{id:draftId,status,order:status==='OPEN'?null:{id:orderId,test,displayFinancialStatus:'PAID',email:'buyer@example.com',subtotalPriceSet:{shopMoney:{amount:'35.00',currencyCode:'USD'}},totalShippingPriceSet:{shopMoney:{amount:'5.00',currencyCode:'USD'}},totalDiscountsSet:{shopMoney:{amount:discount,currencyCode:'USD'}},totalPriceSet:{shopMoney:{amount:'43.00',currencyCode:'USD'}},totalReceivedSet:{shopMoney:{amount:'43.00',currencyCode:'USD'}},totalRefundedSet:{shopMoney:{amount:refunded,currencyCode:'USD'}},totalTaxSet:{shopMoney:{amount:'3.00',currencyCode:'USD'}},currentTotalTaxSet:{shopMoney:{amount:'3.00',currencyCode:'USD'}},lineItems:{nodes:[{quantity:1,requiresShipping:shipping,variant:{id:variant},originalTotalSet:{shopMoney:{amount:'35.00',currencyCode:'USD'}}}]},transactionsCount:{count:1},transactions:[{id:`gid://shopify/OrderTransaction/${suffix}`,kind:'SALE',status:'SUCCESS',gateway:'bogus',amountSet:{shopMoney:{amount:'43.00',currencyCode:'USD'}}}]}}}})};
    throw Error('unexpected request '+query);
  });
  vi.stubGlobal('fetch',fetcher);
  return {setPrice:(x:string)=>{price=x},setAvailable:(x:boolean)=>{available=x},setShipping:(x:boolean)=>{shipping=x},setTest:(x:boolean)=>{test=x},setDiscount:(x:string)=>{discount=x},setStatus:(x:string)=>{status=x},setRefunded:(x:string)=>{refunded=x},setVariant:(x:string)=>{variant=x},fetcher};
}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
describe('physical test checkout',()=>{
  it('defaults closed and requires hold plus buyer shipping evidence',()=>{
    ready();vi.stubEnv('PHYSICAL_TEST_PRODUCT_EVIDENCE','{}');
    expect(physicalTestCheckoutReadiness(productId)).toContain('PROVIDER_HOLD_OR_SHIPPING_UNVERIFIED');
    vi.stubEnv('COMMERCE_CHECKOUT_MODE','live');
    expect(physicalTestCheckoutReadiness(productId)).toContain('PHYSICAL_TEST_MODE_REQUIRED');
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
    await expect(reconcileCheckout(checkout.id)).rejects.toMatchObject({code:'PHYSICAL_TOTAL_MISMATCH'});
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
    expect(await result.json()).toMatchObject({status:'needs_review',reconciliationError:'PHYSICAL_REFUND_NEEDS_REVIEW'});
    expect(checkoutStatus(owner,checkout.id).status).toBe('needs_review');
  });
});
