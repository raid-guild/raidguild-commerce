import {afterEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {SignJWT} from 'jose';
import {db} from '../src/lib/db';
import {type Actor} from '../src/lib/security';
import {createQuote,FIELD_GUIDE_ID} from '../src/lib/pricing';
import {activeDuneAccess,claimDunePass,DUNE_PASS_ID,DUNE_CAPABILITY,serviceDuneAccess} from '../src/lib/access-entitlements';
import {dunePaidReadiness} from '../src/lib/config';
import {beginPaidCheckout,reconcileCheckout} from '../src/lib/paid-checkout';
import {GET as portalStart} from '../src/app/portal/start/route';
import {GET as portalCallback} from '../src/app/portal/callback/route';
import {GET as apiGet} from '../src/app/api/v1/[...path]/route';
import {NextRequest} from 'next/server';

const guest:Actor={kind:'guest',key:'guest:dune-test',roles:[],scopes:[]};
function setup(){
  vi.stubEnv('APP_MODE','preview');vi.stubEnv('IDENTITY_PROVIDER','portal');vi.stubEnv('ENABLE_PORTAL_AUTH_IN_PREVIEW','true');vi.stubEnv('DUNE_RELAY_PASS_ENABLED','true');vi.stubEnv('DUNE_RELAY_PASS_ENVIRONMENT','live');
  vi.stubEnv('DUNE_RELAY_RETURN_URL','https://game.example/dune-relay/');vi.stubEnv('PORTAL_ISSUER','https://portal.test');
  vi.stubEnv('DUNE_RELAY_ENTITLEMENT_API_KEY','local-test-key-1234567890-1234567890');vi.stubEnv('PORTAL_LAUNCH_SECRET','local-portal-launch-secret-long-enough');
  vi.stubEnv('COMMERCE_CHECKOUT_MODE','shopify_test');vi.stubEnv('ENABLE_PAID_DIGITAL_CHECKOUT_POC','true');
}
function buyer(portalId='123'){
  const userId=`usr_${randomUUID()}`;
  db().query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[userId,'Test player']);
  db().query('INSERT INTO external_identities(issuer,portal_user_id,user_id) VALUES(?1,?2,?3)',['https://portal.test',portalId,userId]);
  return {kind:'user' as const,key:`user:${userId}`,userId,portalAuthenticated:true,roles:[],scopes:[]};
}
afterEach(()=>vi.unstubAllEnvs());

describe('Dune campaign pass',()=>{
  it('requires Portal for every quote, permits live $0 claim in Shopify test mode, and gives an idempotent account grant',async()=>{
    setup();
    await expect(createQuote(guest,{productId:DUNE_PASS_ID,amountMinor:0})).rejects.toMatchObject({code:'LOGIN_REQUIRED'});
    const a=buyer(String(Date.now()));
    const stale={...a,portalAuthenticated:false};
    await expect(createQuote(stale,{productId:DUNE_PASS_ID,amountMinor:0})).rejects.toMatchObject({code:'PORTAL_LOGIN_REQUIRED'});
    const q=await createQuote(a,{productId:DUNE_PASS_ID,amountMinor:0});
    expect(q).toMatchObject({status:'ready_free',finalMinor:0});
    const first=claimDunePass(a,q.id);
    expect(first).toMatchObject({status:'active',returnUrl:'https://game.example/dune-relay/'});
    expect(claimDunePass(a,q.id).grantId).toBe(first.grantId);
    expect(activeDuneAccess(a.userId)?.id).toBe(first.grantId);
    expect((await createQuote(a,{productId:DUNE_PASS_ID,amountMinor:0})).status).toBe('already_unlocked');
    const b=buyer(String(Date.now()+1));
    expect(()=>claimDunePass(b,q.id)).toThrowError(expect.objectContaining({code:'QUOTE_NOT_FOUND'}));
    expect(db().query('SELECT count(*) n FROM commerce_financial_events WHERE checkout_id=?1',[q.id]).rows[0].n).toBe(0);
  });
  it('separates test and live access and revokes only the paid source',()=>{
    setup();const a=buyer(String(Date.now()+2));
    db().query("INSERT INTO commerce_access_grants(id,user_id,product_id,capability,environment,source_kind,source_ref) VALUES(?1,?2,?3,?4,'test','free_claim',?2)",[`acg_${randomUUID()}`,a.userId,DUNE_PASS_ID,DUNE_CAPABILITY]);
    expect(activeDuneAccess(a.userId)).toBeNull();
    const paid=`chk_${randomUUID()}`;
    // A paid grant may be revoked without touching an independent free claim.
    db().query("INSERT INTO commerce_access_grants(id,user_id,product_id,capability,environment,source_kind,source_ref) VALUES(?1,?2,?3,?4,'live','paid_checkout',?5)",[`acg_${randomUUID()}`,a.userId,DUNE_PASS_ID,DUNE_CAPABILITY,paid]);
    expect(activeDuneAccess(a.userId)).toBeTruthy();
    db().query("UPDATE commerce_access_grants SET status='revoked' WHERE source_kind='paid_checkout' AND source_ref=?1",[paid]);
    expect(activeDuneAccess(a.userId)).toBeNull();
  });
  it('exposes only fixed account capability through a separate service credential',()=>{
    setup();const portalId=String(Date.now()+3),a=buyer(portalId);
    const lookup=()=>serviceDuneAccess('Bearer local-test-key-1234567890-1234567890','https://portal.test',portalId);
    expect(lookup()).toMatchObject({schemaVersion:1,productId:DUNE_PASS_ID,capability:DUNE_CAPABILITY,active:false,environment:'live'});
    expect(()=>serviceDuneAccess('Bearer wrong','https://portal.test',portalId)).toThrowError(expect.objectContaining({status:401}));
    expect(()=>serviceDuneAccess('Bearer local-test-key-1234567890-1234567890','https://evil.test',portalId)).toThrowError(expect.objectContaining({code:'INVALID_ISSUER'}));
    expect(()=>serviceDuneAccess('Bearer local-test-key-1234567890-1234567890','https://portal.test','invalid')).toThrowError(expect.objectContaining({code:'INVALID_PORTAL_USER_ID'}));
    db().query("INSERT INTO commerce_access_grants(id,user_id,product_id,capability,environment,source_kind,source_ref) VALUES(?1,?2,?3,?4,'live','free_claim',?2)",[`acg_${randomUUID()}`,a.userId,DUNE_PASS_ID,DUNE_CAPABILITY]);
    expect(lookup()).toMatchObject({active:true,portalUserId:portalId});
    expect(JSON.stringify(lookup())).not.toContain(a.userId);
  });
  it('does not create a paid checkout when live entitlement mode and Shopify test mode differ',async()=>{
    setup();const a=buyer(String(Date.now()+4));
    const quote=await createQuote(a,{productId:DUNE_PASS_ID,amountMinor:500});
    expect(quote).toMatchObject({status:'paid_checkout_unavailable',reason:'DUNE_PAYMENT_ENVIRONMENT_MISMATCH'});
    expect(dunePaidReadiness()).toContain('DUNE_PAYMENT_ENVIRONMENT_MISMATCH');
    await expect(beginPaidCheckout(a,quote.id,'buyer@example.com')).rejects.toMatchObject({code:'DUNE_PAYMENT_ENVIRONMENT_MISMATCH'});
    expect(db().query('SELECT 1 FROM checkout_attempts WHERE quote_id=?1',[quote.id]).rowCount).toBe(0);
  });
  it('does not advertise an unverifiable claim if Portal or the service credential is missing',async()=>{
    setup();const a=buyer(String(Date.now()+7));
    vi.stubEnv('DUNE_RELAY_ENTITLEMENT_API_KEY','');
    await expect(createQuote(a,{productId:DUNE_PASS_ID,amountMinor:0})).rejects.toMatchObject({code:'DUNE_FREE_CLAIM_NOT_READY'});
    vi.stubEnv('DUNE_RELAY_ENTITLEMENT_API_KEY','local-test-key-1234567890-1234567890');
    vi.stubEnv('ENABLE_PORTAL_AUTH_IN_PREVIEW','false');
    await expect(createQuote(a,{productId:DUNE_PASS_ID,amountMinor:0})).rejects.toMatchObject({code:'DUNE_FREE_CLAIM_NOT_READY'});
  });
  it('keeps the local pass catalog visible when Shopify catalog is unavailable',async()=>{
    setup();vi.stubEnv('CATALOG_PROVIDER','shopify');vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','local-test-token');vi.stubEnv('ENABLE_DIGITAL_POC','false');
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('Shopify unavailable')));
    const response=await apiGet(new NextRequest('http://test/api/v1/catalog/products'),{params:Promise.resolve({path:['catalog','products']})});
    expect(response.status).toBe(200);
    const body=await response.json();
    expect(body.degraded).toMatchObject({shopifyUnavailable:true});
    expect(body.items.map((item:{id:string})=>item.id)).toContain(DUNE_PASS_ID);
  });
  it('preserves Field Guide product identity for existing guest checkout',()=>{
    setup();expect(FIELD_GUIDE_ID).toBe('rg:digital:field-guide-pdf');
  });
  it('binds Portal launch to a one-use browser intent and retains the pass product destination',async()=>{
    setup();vi.stubEnv('APP_ORIGIN','http://127.0.0.1:3315');vi.stubEnv('IDENTITY_PROVIDER','portal');
    vi.stubEnv('PORTAL_LAUNCH_SECRET','local-portal-launch-secret-long-enough');
    const started=await portalStart(new Request('http://127.0.0.1:3315/portal/start?return=%2Fproducts%2Fdune-relay-pass'));
    expect(started.status).toBe(302);
    const rawCookie=started.headers.get('set-cookie')||'';
    const nonce=rawCookie.match(/rg_commerce_launch=([a-f0-9]{64})/)?.[1];expect(nonce).toBeTruthy();
    expect(started.headers.get('location')).toContain(encodeURIComponent(`/api/modules/commerce/launch?state=${nonce}`));
    const userID=String(Date.now()+6);
    const jwt=await new SignJWT({typ:'portal_module_launch',moduleSlug:'commerce',userID,roles:['member'],scopes:['profile:read'],launchState:nonce}).setProtectedHeader({alg:'HS256'}).setIssuer('https://portal.test').setAudience('commerce').setSubject(`user:${userID}`).setJti(randomUUID()).setIssuedAt().setExpirationTime('60s').sign(new TextEncoder().encode(process.env.PORTAL_LAUNCH_SECRET));
    const callbackUrl=`http://127.0.0.1:3315/portal/callback?token=${encodeURIComponent(jwt)}`;
    const result=await portalCallback(new Request(callbackUrl,{headers:{cookie:`rg_commerce_launch=${nonce}`}}));
    expect(result.status).toBe(302);expect(result.headers.get('location')).toBe('http://127.0.0.1:3315/products/dune-relay-pass');
    expect(result.headers.get('set-cookie')).toContain('rg_commerce_session=');
    const replay=await portalCallback(new Request(callbackUrl,{headers:{cookie:`rg_commerce_launch=${nonce}`}}));
    expect(replay.headers.get('location')).toContain('/portal/auth-error?code=LAUNCH_INTENT_EXPIRED');
    const bad=await portalStart(new Request('http://127.0.0.1:3315/portal/start?return=https%3A%2F%2Fevil.test%2F'));
    expect(bad.status).toBe(422);
  });
  it('grants only after verified paid readback and revokes that source after a partial refund',async()=>{
    setup();vi.stubEnv('DUNE_RELAY_PASS_ENVIRONMENT','test');
    vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');vi.stubEnv('SHOPIFY_ADMIN_ACCESS_TOKEN','test-token');
    vi.stubEnv('SHOPIFY_WEBHOOK_SECRET','webhook-secret');vi.stubEnv('DUNE_RELAY_PASS_SHOPIFY_VARIANT_ID','gid://shopify/ProductVariant/987');
    vi.stubEnv('SENDGRID_API_KEY','test-email-key');vi.stubEnv('COMMERCE_EMAIL_FROM','receipts@example.com');
    const a=buyer(String(Date.now()+5));const shopId=String(Date.now());let orderState:'PENDING'|'PAID'|'PARTIALLY_REFUNDED'='PENDING';let refunded=0;
    const fetcher=vi.fn().mockImplementation(async(_url:string,options:{body:string})=>{
      const query=JSON.parse(options.body).query as string;
      if(query.includes('query CommerceVariant'))return {ok:true,json:async()=>({data:{node:{id:'gid://shopify/ProductVariant/987',inventoryItem:{requiresShipping:false}}}})};
      if(query.includes('mutation CommerceDraft'))return {ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:`gid://shopify/DraftOrder/${shopId}`,invoiceUrl:'https://example.myshopify.com/invoices/987'},userErrors:[]}}})};
      if(query.includes('query CommerceDraftStatus'))return {ok:true,json:async()=>({data:{draftOrder:{id:`gid://shopify/DraftOrder/${shopId}`,status:orderState==='PENDING'?'OPEN':'COMPLETED',order:orderState==='PENDING'?null:{id:`gid://shopify/Order/${shopId}`,test:true,displayFinancialStatus:orderState,email:'buyer@example.com',subtotalPriceSet:{shopMoney:{amount:'5.00',currencyCode:'USD'}},totalReceivedSet:{shopMoney:{amount:'5.00',currencyCode:'USD'}},totalRefundedSet:{shopMoney:{amount:(refunded/100).toFixed(2),currencyCode:'USD'}},totalTaxSet:{shopMoney:{amount:'0.00',currencyCode:'USD'}},currentTotalTaxSet:{shopMoney:{amount:'0.00',currencyCode:'USD'}},lineItems:{nodes:[{quantity:1,requiresShipping:false,variant:{id:'gid://shopify/ProductVariant/987'},originalTotalSet:{shopMoney:{amount:'5.00',currencyCode:'USD'}}}]},transactionsCount:{count:1},transactions:[{kind:'SALE',status:'SUCCESS',gateway:'bogus',amountSet:{shopMoney:{amount:'5.00',currencyCode:'USD'}}}]}}}})};
      throw Error('Unexpected Shopify call');
    });
    vi.stubGlobal('fetch',fetcher);
    const quote=await createQuote(a,{productId:DUNE_PASS_ID,amountMinor:500});expect(quote.status).toBe('ready_paid');
    const checkout=await beginPaidCheckout(a,quote.id,'buyer@example.com');expect(checkout.status).toBe('pending');
    expect(activeDuneAccess(a.userId)).toBeNull();
    // The player claims $0 while the earlier paid invoice is pending. Both sources are valid in the same environment.
    const freeQuote=await createQuote(a,{productId:DUNE_PASS_ID,amountMinor:0});
    const freeGrant=claimDunePass(a,freeQuote.id);
    expect(freeGrant.status).toBe('active');
    expect((await reconcileCheckout(checkout.id)).status).toBe('pending');
    orderState='PAID';expect((await reconcileCheckout(checkout.id)).status).toBe('paid');
    expect(db().query("SELECT count(*) n FROM commerce_access_grants WHERE user_id=?1 AND environment='test' AND status='active'",[a.userId]).rows[0].n).toBe(2);
    expect(db().query("SELECT count(*) n FROM paid_digital_grants WHERE checkout_id=?1",[checkout.id]).rows[0].n).toBe(0);
    expect(db().query("SELECT count(*) n FROM outbox WHERE kind='paid_dune_receipt' AND json_extract(payload,'$.checkoutId')=?1",[checkout.id]).rows[0].n).toBe(1);
    orderState='PARTIALLY_REFUNDED';refunded=100;await reconcileCheckout(checkout.id);
    expect(activeDuneAccess(a.userId)?.id).toBe(freeGrant.grantId);
    expect(db().query("SELECT status FROM commerce_access_grants WHERE checkout_id=?1",[checkout.id]).rows[0].status).toBe('revoked');
  });
});
