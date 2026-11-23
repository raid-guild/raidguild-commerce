import {createHmac,randomUUID} from 'node:crypto';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/lib/db';
import {authorizedContributionService,beginContributionCheckout,contributionMode,deliverOneContributionEvent,reconcileContributionCheckout,validateContributionAuthorization} from '../src/lib/member-contributions';
import {acceptWebhook,processWebhookInbox} from '../src/lib/paid-checkout';

const amount=(n:number)=>({amount:(n/100).toFixed(2),currencyCode:'USD'});
function ready(){
  vi.stubEnv('APP_MODE','preview');vi.stubEnv('COMMERCE_CHECKOUT_MODE','shopify_test');vi.stubEnv('MEMBER_CONTRIBUTION_MODE','shopify_test');
  vi.stubEnv('PARTICIPATION_PORTAL_ISSUER','https://portal.raidguild.org');vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');
  vi.stubEnv('SHOPIFY_ADMIN_ACCESS_TOKEN','test-token');vi.stubEnv('MEMBER_CONTRIBUTION_PRODUCT_GID','gid://shopify/Product/101');
  vi.stubEnv('MEMBER_CONTRIBUTION_VARIANTS_JSON',JSON.stringify({'2000':'gid://shopify/ProductVariant/202'}));
  vi.stubEnv('PARTICIPATION_BILLING_EVENTS_URL','https://participation.example/api/v1/billing/member-contributions/events');
  vi.stubEnv('PARTICIPATION_BILLING_WRITE_KEY','test-delivery-key');
  vi.stubEnv('SHOPIFY_WEBHOOK_SECRET','test-webhook-secret');
}
function auth(){const now=Date.now();return {schemaVersion:1,authorizationId:randomUUID(),environment:'shopify_test',portalIssuer:'https://portal.raidguild.org',portalUserId:'member-1',planKey:'member_share_20',periodKey:'2026-11',currency:'USD',amountMinor:2000,receiptEmail:'member@example.com',authorizedAt:new Date(now).toISOString(),authorizationExpiresAt:new Date(now+600_000).toISOString()};}
function shop(){
  let financial='PENDING',refund=0,checkoutId='';
  vi.stubGlobal('fetch',vi.fn(async (url:string,options:{body?:string})=>{
    if(url.startsWith('https://participation.example/'))return {ok:true,status:200};
    const query=JSON.parse(options.body||'{}').query as string;
    if(query.includes('query CommerceVariant'))return {ok:true,json:async()=>({data:{node:{id:'gid://shopify/ProductVariant/202',price:'20.00',inventoryItem:{requiresShipping:false},product:{id:'gid://shopify/Product/101',status:'ACTIVE'}}}})};
    if(query.includes('mutation CommerceDraft')){checkoutId=JSON.parse(options.body||'{}').variables.input.customAttributes[0].value;return {ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:'gid://shopify/DraftOrder/303',invoiceUrl:'https://example.myshopify.com/invoices/test'},userErrors:[]}}})};}
    if(query.includes('query CommerceDraftRecovery'))return {ok:true,json:async()=>({data:{draftOrder:{id:'gid://shopify/DraftOrder/303',status:financial==='PENDING'?'OPEN':'COMPLETED',email:'member@example.com',invoiceUrl:'https://example.myshopify.com/invoices/test',order:financial==='PENDING'?null:{id:'gid://shopify/Order/404'},customAttributes:[{key:'rg_commerce_checkout_id',value:checkoutId}],acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false,lineItems:{nodes:[{quantity:1,requiresShipping:false,variant:{id:'gid://shopify/ProductVariant/202'},priceOverride:{amount:'20.00',currencyCode:'USD'},originalTotalSet:{shopMoney:amount(2000)},discountedTotalSet:{shopMoney:amount(2000)},totalDiscountSet:{shopMoney:amount(0)},appliedDiscount:null}]}}}})};
    if(query.includes('query CommerceDraftStatus'))return {ok:true,json:async()=>({data:{draftOrder:{id:'gid://shopify/DraftOrder/303',status:financial==='PENDING'?'OPEN':'COMPLETED',order:financial==='PENDING'?null:{id:'gid://shopify/Order/404',test:true,displayFinancialStatus:financial,email:'member@example.com',subtotalPriceSet:{shopMoney:amount(2000)},totalReceivedSet:{shopMoney:amount(2000)},totalRefundedSet:{shopMoney:amount(refund)},totalTaxSet:{shopMoney:amount(0)},currentTotalTaxSet:{shopMoney:amount(0)},totalShippingPriceSet:{shopMoney:amount(0)},totalDiscountsSet:{shopMoney:amount(0)},totalPriceSet:{shopMoney:amount(2000)},lineItems:{nodes:[{quantity:1,requiresShipping:false,variant:{id:'gid://shopify/ProductVariant/202'},originalTotalSet:{shopMoney:amount(2000)},discountedTotalSet:{shopMoney:amount(2000)},totalDiscountSet:{shopMoney:amount(0)}}]},transactionsCount:{count:1},transactions:[{id:'gid://shopify/OrderTransaction/505',kind:'SALE',status:'SUCCESS',gateway:'bogus',amountSet:{shopMoney:amount(2000)}}]}}}})};
    throw Error('unexpected Shopify query');
  }));
  return {paid(){financial='PAID'},refund(n:number){refund=n;financial='PARTIALLY_REFUNDED'}};
}
afterEach(()=>{
  db().query('DELETE FROM member_contribution_outbox');
  db().query('DELETE FROM member_contribution_events');
  db().query('DELETE FROM member_contribution_checkouts');
  vi.unstubAllEnvs();vi.unstubAllGlobals();
});

describe('member contribution Shopify TEST isolation',()=>{
  it('fails closed for live mode and invalid authorization',()=>{
    vi.stubEnv('MEMBER_CONTRIBUTION_MODE','live');expect(()=>contributionMode()).toThrow();
    ready();vi.stubEnv('PARTICIPATION_CONTRIBUTION_CHECKOUT_KEY','only-for-participation');
    expect(authorizedContributionService(new Headers())).toBe(false);
    expect(authorizedContributionService(new Headers({Authorization:'Bearer wrong'}))).toBe(false);
    expect(authorizedContributionService(new Headers({Authorization:'Bearer only-for-participation'}))).toBe(true);
    expect(()=>validateContributionAuthorization({...auth(),environment:'live'})).toThrow();
    expect(()=>validateContributionAuthorization({...auth(),amountMinor:2100})).toThrow();
  });
  it('creates one idempotent draft, verifies capture/refund, and delivers only a separate test event',async()=>{
    ready();const remote=shop(),input=auth();
    const first=await beginContributionCheckout(input);
    expect(first.status).toBe('pending');expect((await beginContributionCheckout(input)).commerceCheckoutId).toBe(first.commerceCheckoutId);
    await expect(beginContributionCheckout({...input,amountMinor:4000,planKey:'member_share_40'})).rejects.toMatchObject({code:'CONTRIBUTION_AUTHORIZATION_CONFLICT'});
    remote.paid();expect((await reconcileContributionCheckout(first.commerceCheckoutId)).status).toBe('captured');
    expect(await deliverOneContributionEvent()).toBe(true);
    remote.refund(500);expect((await reconcileContributionCheckout(first.commerceCheckoutId)).status).toBe('refunded');
    expect(db().query('SELECT * FROM member_contribution_events WHERE checkout_id=?1',[first.commerceCheckoutId]).rowCount).toBe(2);
    expect(db().query('SELECT * FROM paid_digital_grants WHERE checkout_id=?1',[first.commerceCheckoutId]).rowCount).toBe(0);
    expect(db().query('SELECT * FROM checkout_attempts WHERE id=?1',[first.commerceCheckoutId]).rowCount).toBe(0);
  });
  it('routes an HMAC-verified contribution webhook without Field Guide fulfillment',async()=>{
    ready();const remote=shop(),checkout=await beginContributionCheckout(auth());remote.paid();
    const raw=Buffer.from(JSON.stringify({note_attributes:[{name:'rg_commerce_checkout_id',value:checkout.commerceCheckoutId}]}));
    const headers=new Headers({'x-shopify-hmac-sha256':createHmac('sha256','test-webhook-secret').update(raw).digest('base64'),'x-shopify-shop-domain':'example.myshopify.com','x-shopify-topic':'orders/paid','x-shopify-webhook-id':randomUUID()});
    expect(acceptWebhook(headers,raw).received).toBe(true);
    expect(await processWebhookInbox()).toBe(true);
    expect(db().query('SELECT * FROM member_contribution_events WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(1);
    expect(db().query('SELECT * FROM checkout_attempts WHERE id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(0);
    expect(db().query('SELECT * FROM paid_digital_grants WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(0);
  });
  it('claims an outbox row once across concurrent delivery workers',async()=>{
    ready();const remote=shop(),checkout=await beginContributionCheckout(auth());remote.paid();
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    let finish!: (value:{ok:boolean;status:number})=>void;
    const pending=new Promise<{ok:boolean;status:number}>(resolve=>{finish=resolve});
    const calls:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>{calls.push(url);return pending}));
    const first=deliverOneContributionEvent();
    expect(await deliverOneContributionEvent()).toBe(false);
    expect(calls).toHaveLength(1);
    finish({ok:true,status:200});expect(await first).toBe(true);
    expect(db().query('SELECT status FROM member_contribution_outbox').rows[0].status).toBe('delivered');
  });
  it('keeps refund evidence when an older capture readback arrives',async()=>{
    ready();const remote=shop(),checkout=await beginContributionCheckout(auth());remote.paid();
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    remote.refund(500);await reconcileContributionCheckout(checkout.commerceCheckoutId);
    remote.refund(0);
    await expect(reconcileContributionCheckout(checkout.commerceCheckoutId)).rejects.toMatchObject({code:'CONTRIBUTION_REFUND_REGRESSION'});
    const row=db().query('SELECT status,refunded_subtotal_minor FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0];
    expect(row).toMatchObject({status:'refunded',refunded_subtotal_minor:500});
    expect(db().query('SELECT * FROM member_contribution_events WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(2);
  });
  it('retries a failed outbox post without emitting another economic event',async()=>{
    ready();const remote=shop(),checkout=await beginContributionCheckout(auth());remote.paid();
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce({ok:false,status:503}).mockResolvedValueOnce({ok:true,status:200}));
    expect(await deliverOneContributionEvent()).toBe(true);
    expect(db().query('SELECT status,attempts FROM member_contribution_outbox').rows[0]).toMatchObject({status:'pending',attempts:1});
    db().query("UPDATE member_contribution_outbox SET next_attempt_at=datetime(CURRENT_TIMESTAMP,'-1 second')");
    expect(await deliverOneContributionEvent()).toBe(true);
    expect(db().query('SELECT status,attempts FROM member_contribution_outbox').rows[0]).toMatchObject({status:'delivered',attempts:2});
    expect(db().query('SELECT * FROM member_contribution_events WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(1);
  });
});
