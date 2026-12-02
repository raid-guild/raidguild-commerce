import {createHmac,randomUUID} from 'node:crypto';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {db} from '../src/lib/db';
import {authorizedContributionService,beginContributionCheckout,contributionMode,deliverOneContributionEvent,reconcileContributionCheckout,reconcileOnePendingContribution,validateContributionAuthorization} from '../src/lib/member-contributions';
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
function liveReady(){ready();vi.stubEnv('COMMERCE_CHECKOUT_MODE','live');vi.stubEnv('MEMBER_CONTRIBUTION_MODE','shopify_live');vi.stubEnv('MEMBER_CONTRIBUTION_LIVE_ENABLED','true');vi.stubEnv('MEMBER_CONTRIBUTION_LIVE_POLICY_VERSION','pilot-v1')}
function liveAuth(){return {...auth(),environment:'shopify_live',policyVersion:'pilot-v1'}}
function shop(testOrder=true,manual=false,paymentType='CardPaymentDetails',transactionKind='SALE',parentOverride:Record<string,unknown>={}){
  let financial='PENDING',refund=0,checkoutId='',draftCreates=0;
  vi.stubGlobal('fetch',vi.fn(async (url:string,options:{body?:string})=>{
    if(url.startsWith('https://participation.example/'))return {ok:true,status:200};
    const query=JSON.parse(options.body||'{}').query as string;
    if(query.includes('query CommerceVariant'))return {ok:true,json:async()=>({data:{node:{id:'gid://shopify/ProductVariant/202',price:'20.00',inventoryItem:{requiresShipping:false},product:{id:'gid://shopify/Product/101',status:'ACTIVE'}}}})};
    if(query.includes('mutation CommerceDraft')){draftCreates++;checkoutId=JSON.parse(options.body||'{}').variables.input.customAttributes[0].value;return {ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:'gid://shopify/DraftOrder/303',invoiceUrl:'https://example.myshopify.com/invoices/test'},userErrors:[]}}})};}
    if(query.includes('query CommerceDraftRecovery'))return {ok:true,json:async()=>({data:{draftOrder:{id:'gid://shopify/DraftOrder/303',status:financial==='PENDING'?'OPEN':'COMPLETED',email:'member@example.com',invoiceUrl:'https://example.myshopify.com/invoices/test',order:financial==='PENDING'?null:{id:'gid://shopify/Order/404'},customAttributes:[{key:'rg_commerce_checkout_id',value:checkoutId}],acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false,lineItems:{nodes:[{quantity:1,requiresShipping:false,variant:{id:'gid://shopify/ProductVariant/202'},priceOverride:{amount:'20.00',currencyCode:'USD'},originalTotalSet:{shopMoney:amount(2000)},discountedTotalSet:{shopMoney:amount(2000)},totalDiscountSet:{shopMoney:amount(0)},appliedDiscount:null}]}}}})};
    if(query.includes('query CommerceDraftStatus'))return {ok:true,json:async()=>({data:{draftOrder:{id:'gid://shopify/DraftOrder/303',status:financial==='PENDING'?'OPEN':'COMPLETED',order:financial==='PENDING'?null:{id:'gid://shopify/Order/404',test:testOrder,displayFinancialStatus:financial,email:'member@example.com',subtotalPriceSet:{shopMoney:amount(2000)},totalReceivedSet:{shopMoney:amount(2000)},totalRefundedSet:{shopMoney:amount(refund)},totalTaxSet:{shopMoney:amount(0)},currentTotalTaxSet:{shopMoney:amount(0)},totalShippingPriceSet:{shopMoney:amount(0)},totalDiscountsSet:{shopMoney:amount(0)},totalPriceSet:{shopMoney:amount(2000)},lineItems:{nodes:[{id:'gid://shopify/LineItem/606',quantity:1,requiresShipping:false,variant:{id:'gid://shopify/ProductVariant/202'},originalTotalSet:{shopMoney:amount(2000)},discountedTotalSet:{shopMoney:amount(2000)},totalDiscountSet:{shopMoney:amount(0)}}]},transactionsCount:{count:1},transactions:[{id:'gid://shopify/OrderTransaction/505',kind:transactionKind,status:'SUCCESS',gateway:'bogus',manualPaymentGateway:manual,test:testOrder,processedAt:'2026-11-15T12:00:00Z',createdAt:'2026-11-15T12:00:00Z',paymentDetails:transactionKind==='CAPTURE'?null:{__typename:paymentType},parentTransaction:transactionKind==='CAPTURE'?{kind:'AUTHORIZATION',status:'SUCCESS',gateway:'bogus',manualPaymentGateway:manual,test:testOrder,paymentDetails:{__typename:paymentType},...parentOverride}:null,amountSet:{shopMoney:amount(2000)}}]}}}})};
    throw Error('unexpected Shopify query');
  }));
  return {paid(){financial='PAID'},refund(n:number){refund=n;financial='PARTIALLY_REFUNDED'},setPaymentType(value:string){paymentType=value},setManual(value:boolean){manual=value},draftCreates(){return draftCreates}};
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
  it('allows live creation only under its independent gate and reconciles after disabling new creation',async()=>{
    ready();shop(false);
    vi.stubEnv('COMMERCE_CHECKOUT_MODE','live');
    vi.stubEnv('MEMBER_CONTRIBUTION_MODE','shopify_live');
    vi.stubEnv('MEMBER_CONTRIBUTION_LIVE_POLICY_VERSION','pilot-v1');
    const live={...auth(),environment:'shopify_live',policyVersion:'pilot-v1'};
    await expect(beginContributionCheckout(live)).rejects.toMatchObject({code:'MEMBER_CONTRIBUTION_LIVE_DISABLED'});
    vi.stubEnv('MEMBER_CONTRIBUTION_LIVE_ENABLED','true');
    const checkout=await beginContributionCheckout(live);
    expect(checkout.environment).toBe('shopify_live');
    expect(db().query('SELECT environment,policy_version FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0]).toMatchObject({environment:'shopify_live',policy_version:'pilot-v1'});
    vi.stubEnv('MEMBER_CONTRIBUTION_MODE','disabled');
    await expect(beginContributionCheckout(auth())).rejects.toMatchObject({code:'MEMBER_CONTRIBUTION_DISABLED'});
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('pending');
  });
  it('verifies live card capture after creation is disabled and rejects manual-payment evidence',async()=>{
    liveReady();const remote=shop(false),checkout=await beginContributionCheckout(liveAuth());
    vi.stubEnv('MEMBER_CONTRIBUTION_MODE','disabled');remote.paid();
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('captured');
    expect(db().query('SELECT card_capture_verified,captured_at,capture_verified_at FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0]).toMatchObject({card_capture_verified:1,captured_at:'2026-11-15T12:00:00.000Z'});
    expect((await db().query('SELECT payload FROM member_contribution_events WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rows[0].payload).environment).toBe('shopify_live');
    expect(await deliverOneContributionEvent()).toBe(true);
  });
  it('replays separate immutable card proof for existing live captures without changing legacy capture evidence',async()=>{
    liveReady();const remote=shop(false,false,'LocalPaymentMethodsPaymentDetails'),checkout=await beginContributionCheckout(liveAuth());remote.paid();
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    const original=db().query("SELECT source_key,payload FROM member_contribution_events WHERE checkout_id=?1 AND kind='capture_verified'",[checkout.commerceCheckoutId]).rows[0];
    const first=db().query("SELECT payload FROM member_contribution_events WHERE checkout_id=?1 AND kind='card_evidence_verified'",[checkout.commerceCheckoutId]).rows[0];
    expect(first.payload).toMatchObject({cardCaptureVerified:false,capturedAt:'2026-11-15T12:00:00.000Z'});
    remote.setPaymentType('CardPaymentDetails');
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    const proof=db().query("SELECT payload FROM member_contribution_events WHERE checkout_id=?1 AND kind='card_evidence_verified' AND source_key LIKE '%:true:%'",[checkout.commerceCheckoutId]).rows[0];
    expect(proof.payload).toMatchObject({cardCaptureVerified:true,capturedAt:'2026-11-15T12:00:00.000Z'});
    expect(db().query("SELECT source_key,payload FROM member_contribution_events WHERE checkout_id=?1 AND kind='capture_verified'",[checkout.commerceCheckoutId]).rows[0]).toEqual(original);
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    expect(db().query('SELECT * FROM member_contribution_events WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(3);
  });
  it('keeps a verified non-card payment out of the card export without changing payment acceptance',async()=>{
    liveReady();const remote=shop(false,false,'LocalPaymentMethodsPaymentDetails'),checkout=await beginContributionCheckout(liveAuth());remote.paid();
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('captured');
    expect(db().query('SELECT card_capture_verified,capture_verified_at FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0]).toMatchObject({card_capture_verified:0,capture_verified_at:null});
    remote.setPaymentType('CardPaymentDetails');
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('captured');
    const enriched=db().query('SELECT card_capture_verified,capture_verified_at FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0];
    expect(enriched.card_capture_verified).toBe(1);
    expect(Number.isFinite(Date.parse(enriched.capture_verified_at))).toBe(true);
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    expect(db().query('SELECT capture_verified_at FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0].capture_verified_at).toBe(enriched.capture_verified_at);
  });
  it('accepts card classification from a successful matching parent authorization for a capture',async()=>{
    liveReady();const remote=shop(false,false,'CardPaymentDetails','CAPTURE'),checkout=await beginContributionCheckout(liveAuth());remote.paid();
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('captured');
    expect(db().query('SELECT card_capture_verified FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0].card_capture_verified).toBe(1);
  });
  it.each([
    ['test parent',{test:true}],
    ['manual parent',{manualPaymentGateway:true}],
    ['wrong gateway',{gateway:'another-gateway'}],
    ['non-card parent',{paymentDetails:{__typename:'LocalPaymentMethodsPaymentDetails'}}],
  ])('excludes capture with %s from card evidence without rejecting payment',async(_label,parentOverride)=>{
    liveReady();const remote=shop(false,false,'CardPaymentDetails','CAPTURE',parentOverride),checkout=await beginContributionCheckout(liveAuth());remote.paid();
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('captured');
    expect(db().query('SELECT card_capture_verified,capture_verified_at FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0]).toMatchObject({card_capture_verified:0,capture_verified_at:null});
  });
  it('holds a purported live manual-payment capture for review',async()=>{
    liveReady();const remote=shop(false,true),checkout=await beginContributionCheckout(liveAuth());remote.paid();
    await expect(reconcileContributionCheckout(checkout.commerceCheckoutId)).rejects.toMatchObject({code:'CONTRIBUTION_LIVE_CAPTURE_UNVERIFIED'});
    expect(db().query('SELECT status FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0].status).toBe('needs_review');
    expect(db().query('SELECT * FROM member_contribution_events WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(0);
  });
  it('writes a durable leaderboard hold when a previously verified card moves into review',async()=>{
    liveReady();const remote=shop(false),checkout=await beginContributionCheckout(liveAuth());remote.paid();
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    remote.setManual(true);
    await expect(reconcileContributionCheckout(checkout.commerceCheckoutId)).rejects.toMatchObject({code:'CONTRIBUTION_LIVE_CAPTURE_UNVERIFIED'});
    const proofs=db().query("SELECT payload FROM member_contribution_events WHERE checkout_id=?1 AND kind='card_evidence_verified' ORDER BY rowid",[checkout.commerceCheckoutId]).rows;
    expect(proofs.map(row=>row.payload)).toMatchObject([{cardCaptureVerified:true},{cardCaptureVerified:false,cardEvidenceHeld:true}]);
    expect((await reconcileContributionCheckout(checkout.commerceCheckoutId)).status).toBe('needs_review');
    expect(db().query('SELECT * FROM member_contribution_outbox WHERE checkout_id=?1',[checkout.commerceCheckoutId]).rowCount).toBe(3);
  });
  it('creates only one draft when two callers pass variant validation concurrently',async()=>{
    ready();const remote=shop(),input=auth();
    const results=await Promise.all([beginContributionCheckout(input),beginContributionCheckout(input)]);
    expect(results[0].commerceCheckoutId).toBe(results[1].commerceCheckoutId);
    expect(remote.draftCreates()).toBe(1);
  });
  it('moves an abandoned draft preparation into a durable review hold',async()=>{
    ready();const remote=shop(),input=auth(),checkout=await beginContributionCheckout(input);
    db().query("UPDATE member_contribution_checkouts SET status='creating',shopify_draft_id=NULL,invoice_url=NULL,created_at=datetime(CURRENT_TIMESTAMP,'-16 minutes') WHERE id=?1",[checkout.commerceCheckoutId]);
    expect(await reconcileOnePendingContribution()).toBe(true);
    expect(db().query('SELECT status,error_code FROM member_contribution_checkouts WHERE id=?1',[checkout.commerceCheckoutId]).rows[0]).toMatchObject({status:'needs_review',error_code:'DRAFT_PREPARATION_STALE'});
    expect((await beginContributionCheckout(input)).status).toBe('needs_review');
    expect(remote.draftCreates()).toBe(1);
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
  it('keeps a repeatedly unavailable billing event pending past eight attempts',async()=>{
    ready();const remote=shop(),checkout=await beginContributionCheckout(auth());remote.paid();
    await reconcileContributionCheckout(checkout.commerceCheckoutId);
    db().query('UPDATE member_contribution_outbox SET attempts=7');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:503}));
    expect(await deliverOneContributionEvent()).toBe(true);
    expect(db().query('SELECT status,attempts,last_error FROM member_contribution_outbox').rows[0]).toMatchObject({status:'pending',attempts:8,last_error:'HTTP_503'});
  });
});
