import {afterEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {db} from '../src/lib/db';
import type {Actor} from '../src/lib/security';
import {COOKIEJAR_SUPPORTER_ID,COOKIEJAR_SUPPORTER_SLUG,COOKIEJAR_SHOPIFY_PRODUCT_ID,cookiejarProduct} from '../src/lib/cookiejar-supporter';
import {createQuote} from '../src/lib/pricing';
import {beginPaidCheckout,checkoutStatus,deliverOneReceipt,reconcileCheckout} from '../src/lib/paid-checkout';

const variant='gid://shopify/ProductVariant/68607120507012';
const manualReceiptIds:string[]=[];
const parkedReceiptLeases:{id:string;claimed_at:string|null;claim_token:string|null}[]=[];
const guest=():Actor=>({kind:'guest',key:`guest:${randomUUID()}`,roles:[],scopes:[]});
const usd=(minor:number)=>({shopMoney:{amount:(minor/100).toFixed(2),currencyCode:'USD'}});
function ready(mode:'shopify_test'|'live'='shopify_test'){
  vi.stubEnv('APP_MODE','preview');vi.stubEnv('COOKIEJAR_SUPPORTER_PASS_ENABLED','true');
  vi.stubEnv('ENABLE_PAID_DIGITAL_CHECKOUT_POC','true');vi.stubEnv('COMMERCE_CHECKOUT_MODE',mode);
  vi.stubEnv('COOKIEJAR_SUPPORTER_PASS_SHOPIFY_VARIANT_ID',variant);
  vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');vi.stubEnv('SHOPIFY_ADMIN_ACCESS_TOKEN','test-token');
  vi.stubEnv('SHOPIFY_WEBHOOK_SECRET','test-webhook-secret');
  vi.stubEnv('SENDGRID_API_KEY','test-email-key');vi.stubEnv('COMMERCE_EMAIL_FROM','receipts@example.com');
}
function mockShopify(mode:'shopify_test'|'live'='shopify_test'){
  const suffix=String(Date.now())+String(Math.floor(Math.random()*100000));
  const draftId=`gid://shopify/DraftOrder/${suffix}`,orderId=`gid://shopify/Order/${suffix}`;
  let paid=false,totalRefunded=0,currentTax=100,financial='PAID',variantProduct=COOKIEJAR_SHOPIFY_PRODUCT_ID;
  const fetcher=vi.fn().mockImplementation(async(url:string,options:{body:string})=>{
    if(url==='https://api.sendgrid.com/v3/mail/send')return {ok:true};
    const query=JSON.parse(options.body).query as string;
    if(query.includes('query CommerceVariant'))return {ok:true,json:async()=>({data:{node:{id:variant,inventoryItem:{requiresShipping:false},product:{id:variantProduct,status:'ACTIVE'}}}})};
    if(query.includes('mutation CommerceDraft'))return {ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:draftId,invoiceUrl:'https://example.myshopify.com/invoices/supporter'},userErrors:[]}}})};
    if(query.includes('query CommerceDraftStatus'))return {ok:true,json:async()=>({data:{draftOrder:{id:draftId,status:paid?'COMPLETED':'OPEN',order:paid?{
      id:orderId,test:mode==='shopify_test',displayFinancialStatus:financial,email:'buyer@example.com',
      subtotalPriceSet:usd(500),totalReceivedSet:usd(600),totalRefundedSet:usd(totalRefunded),
      totalTaxSet:usd(100),currentTotalTaxSet:usd(currentTax),lineItems:{nodes:[{quantity:1,requiresShipping:false,variant:{id:variant},originalTotalSet:usd(500)}]},
      transactionsCount:{count:1},transactions:[{kind:'SALE',status:'SUCCESS',gateway:'bogus',amountSet:usd(600)}]
    }:null}}})};
    throw Error(`Unexpected Shopify request: ${query.slice(0,60)}`);
  });
  vi.stubGlobal('fetch',fetcher);
  return {fetcher,setPaid:()=>{paid=true},setRefund:(total:number,tax:number,status:string)=>{totalRefunded=total;currentTax=100-tax;financial=status},setVariantProduct:(id:string)=>{variantProduct=id}};
}
afterEach(()=>{
  for(const row of db().query('SELECT id FROM checkout_attempts WHERE product_id=?1',[COOKIEJAR_SUPPORTER_ID]).rows){
    db().query("DELETE FROM outbox WHERE json_extract(payload,'$.checkoutId')=?1",[row.id]);
    db().query('DELETE FROM commerce_financial_events WHERE checkout_id=?1',[row.id]);
    db().query('DELETE FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[row.id]);
    db().query('DELETE FROM checkout_attempts WHERE id=?1',[row.id]);
  }
  db().query('DELETE FROM price_quotes WHERE product_id=?1',[COOKIEJAR_SUPPORTER_ID]);
  for(const id of manualReceiptIds)db().query('DELETE FROM outbox WHERE id=?1',[id]);
  manualReceiptIds.length=0;
  for(const row of parkedReceiptLeases)db().query('UPDATE outbox SET claimed_at=?2,claim_token=?3 WHERE id=?1',[row.id,row.claimed_at,row.claim_token]);
  parkedReceiptLeases.length=0;
  vi.unstubAllEnvs();vi.unstubAllGlobals();
});

describe('CookieJar supporter checkout',()=>{
  it('quotes guests without Portal or a PDF asset, with a $0.50 minimum and repeatable contributions',async()=>{
    ready();const a=guest();
    expect(cookiejarProduct()).toMatchObject({id:COOKIEJAR_SUPPORTER_ID,slug:COOKIEJAR_SUPPORTER_SLUG,category:'apps',body:{type:'digital',pricing:{minimumMinor:50}}});
    await expect(createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:0})).rejects.toMatchObject({code:'INVALID_AMOUNT'});
    expect((await createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:49})).status).toBe('below_payment_cost');
    const first=await createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:50});
    const second=await createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:500});
    expect(first).toMatchObject({status:'ready_paid',finalMinor:50});
    expect(second).toMatchObject({status:'ready_paid',finalMinor:500});
    expect(first.id).not.toBe(second.id);
  });

  it('verifies the exact nonshipping backing variant before creating a draft',async()=>{
    ready();const shop=mockShopify(),a=guest();
    const quote=await createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:500});
    shop.setVariantProduct('gid://shopify/Product/999');
    await expect(beginPaidCheckout(a,quote.id,'buyer@example.com')).rejects.toMatchObject({code:'COOKIEJAR_VARIANT_NOT_VERIFIED'});
    expect(shop.fetcher.mock.calls.some(([,options])=>JSON.parse(options.body).query.includes('mutation CommerceDraft'))).toBe(false);
  });

  it('records only verified payment, sends one receipt, and accounts separately for tax and merchandise refunds',async()=>{
    ready();const shop=mockShopify(),a=guest();
    const quote=await createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:500});
    const checkout=await beginPaidCheckout(a,quote.id,'buyer@example.com');
    expect((await beginPaidCheckout(a,quote.id,'buyer@example.com')).id).toBe(checkout.id);
    expect((await reconcileCheckout(checkout.id)).status).toBe('pending');
    expect(db().query('SELECT 1 FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkout.id]).rowCount).toBe(0);
    expect(db().query("SELECT 1 FROM commerce_financial_events WHERE checkout_id=?1 AND kind='sale'",[checkout.id]).rowCount).toBe(0);
    shop.setPaid();
    expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(db().query('SELECT environment,paid_minor,refunded_product_minor,status FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkout.id]).rows[0]).toMatchObject({environment:'test',paid_minor:500,refunded_product_minor:0,status:'active'});
    expect(db().query("SELECT count(*) n FROM commerce_financial_events WHERE checkout_id=?1 AND kind='sale'",[checkout.id]).rows[0].n).toBe(1);
    expect(db().query("SELECT count(*) n FROM outbox WHERE kind='paid_cookiejar_receipt' AND json_extract(payload,'$.checkoutId')=?1",[checkout.id]).rows[0].n).toBe(1);
    expect(db().query('SELECT 1 FROM paid_digital_grants WHERE checkout_id=?1',[checkout.id]).rowCount).toBe(0);
    expect(db().query('SELECT 1 FROM commerce_access_grants WHERE checkout_id=?1',[checkout.id]).rowCount).toBe(0);
    expect(await deliverOneReceipt()).toBe(true);
    shop.setRefund(100,100,'PARTIALLY_REFUNDED');
    expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(db().query('SELECT refunded_product_minor,status FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkout.id]).rows[0]).toMatchObject({refunded_product_minor:0,status:'active'});
    expect(db().query("SELECT count(*) n FROM commerce_financial_events WHERE checkout_id=?1 AND kind='refund'",[checkout.id]).rows[0].n).toBe(0);
    shop.setRefund(300,100,'PARTIALLY_REFUNDED');
    expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(db().query('SELECT refunded_product_minor,status FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkout.id]).rows[0]).toMatchObject({refunded_product_minor:200,status:'active'});
    shop.setRefund(600,100,'REFUNDED');
    expect((await reconcileCheckout(checkout.id)).status).toBe('refunded');
    expect(db().query('SELECT refunded_product_minor,status FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkout.id]).rows[0]).toMatchObject({refunded_product_minor:500,status:'refunded'});
    expect((await reconcileCheckout(checkout.id)).status).toBe('refunded');
    expect(db().query("SELECT sum(amount_minor) total FROM commerce_financial_events WHERE checkout_id=?1 AND kind='refund'",[checkout.id]).rows[0].total).toBe(-500);
    expect(checkoutStatus(a,checkout.id)).toMatchObject({status:'refunded',checkoutMode:'shopify_test'});
  });

  it('keeps live supporter records distinct from test and never grants a Dune pass',async()=>{
    ready('live');const shop=mockShopify('live'),a=guest();
    const quote=await createQuote(a,{productId:COOKIEJAR_SUPPORTER_ID,amountMinor:500});
    const checkout=await beginPaidCheckout(a,quote.id,'buyer@example.com');shop.setPaid();
    expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(db().query('SELECT environment FROM cookiejar_supporter_purchases WHERE checkout_id=?1',[checkout.id]).rows[0].environment).toBe('live');
    expect(db().query('SELECT 1 FROM commerce_access_grants WHERE checkout_id=?1',[checkout.id]).rowCount).toBe(0);
  });

  it('leases one receipt across concurrent deliveries, retries failure, and recovers an expired lease',async()=>{
    ready();
    parkedReceiptLeases.push(...db().query("SELECT id,claimed_at,claim_token FROM outbox WHERE kind IN ('paid_pdf_receipt','paid_dune_receipt','paid_cookiejar_receipt') AND processed_at IS NULL").rows as typeof parkedReceiptLeases);
    for(const row of parkedReceiptLeases)db().query("UPDATE outbox SET claimed_at=CURRENT_TIMESTAMP,claim_token='test-parked' WHERE id=?1",[row.id]);
    const receipt=(suffix:string)=>{
      const id=`out_${randomUUID()}`;
      manualReceiptIds.push(id);
      db().query("INSERT INTO outbox(id,kind,payload,created_at) VALUES(?1,'paid_cookiejar_receipt',?2,'2000-01-01 00:00:00')",[id,{checkoutId:`chk_${suffix}`,email:'buyer@example.com',returnUrl:'https://cookiejar.raidguild.org/'}]);
      return id;
    };
    const first=receipt('concurrent');
    let release!:(response:{ok:boolean})=>void;
    const pending=new Promise<{ok:boolean}>(resolve=>{release=resolve});
    const fetcher=vi.fn().mockImplementationOnce(()=>pending).mockResolvedValue({ok:true});
    vi.stubGlobal('fetch',fetcher);
    const sender=deliverOneReceipt();
    expect(await deliverOneReceipt()).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    release({ok:true});
    expect(await sender).toBe(true);
    expect(db().query('SELECT processed_at,claim_token FROM outbox WHERE id=?1',[first]).rows[0]).toMatchObject({claim_token:null});
    expect(db().query('SELECT processed_at FROM outbox WHERE id=?1',[first]).rows[0].processed_at).toBeTruthy();

    const retry=receipt('retry');
    fetcher.mockResolvedValueOnce({ok:false});
    expect(await deliverOneReceipt()).toBe(false);
    expect(db().query('SELECT claimed_at,claim_token FROM outbox WHERE id=?1',[retry]).rows[0]).toEqual({claimed_at:null,claim_token:null});
    expect(await deliverOneReceipt()).toBe(true);
    expect(db().query('SELECT processed_at FROM outbox WHERE id=?1',[retry]).rows[0].processed_at).toBeTruthy();

    const expired=receipt('expired');
    db().query("UPDATE outbox SET claimed_at=datetime(CURRENT_TIMESTAMP,'-3 minutes'),claim_token='dead-worker' WHERE id=?1",[expired]);
    expect(await deliverOneReceipt()).toBe(true);
    expect(db().query('SELECT processed_at,claim_token FROM outbox WHERE id=?1',[expired]).rows[0]).toMatchObject({claim_token:null});
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
