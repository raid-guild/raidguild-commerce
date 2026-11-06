import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync, rmSync, readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { SignJWT } from 'jose';
import { NextRequest } from 'next/server';
import { db, healthySchema, migrate } from '../src/lib/db';
import { actor, consumePortalLaunch, type Actor } from '../src/lib/security';
import { createQuote, digitalLibrary, download, floorMinor, freeClaim, tierPrice, FIELD_GUIDE_ID, fieldGuideProduct, trustedPortalLaunchUrl, suggestedMinor } from '../src/lib/pricing';
import { publicConfig } from '../src/lib/config';
import { GET as apiGet, POST as apiPost } from '../src/app/api/v1/[...path]/route';
import { createDigitalDraftOrder } from '../src/lib/shopify-draft-order';

const assetPath=`/tmp/raidguild-pricing-test-${process.pid}.pdf`;
const asset=Buffer.from('%PDF-1.7\n'+('safe private field guide proof\n').repeat(8));
const sha=createHash('sha256').update(asset).digest('hex');
function setup(){
  vi.stubEnv('APP_MODE','preview');vi.stubEnv('APP_ORIGIN','http://test');vi.stubEnv('ENABLE_DIGITAL_POC','true');
  vi.stubEnv('ENABLE_PORTAL_AUTH_IN_PREVIEW','true');vi.stubEnv('DIGITAL_FIELD_GUIDE_ASSET_PATH',assetPath);
  vi.stubEnv('DIGITAL_FIELD_GUIDE_SHA256',sha);vi.stubEnv('PORTAL_ISSUER','https://portal.test');
  vi.stubEnv('PORTAL_LAUNCH_SECRET','test-secret-that-is-long-enough');vi.stubEnv('PORTAL_AUDIENCE','commerce');
  writeFileSync(assetPath,asset);
}
async function launch(roles:string[]=['member']){
  const userID=randomUUID();
  const jwt=await new SignJWT({typ:'portal_module_launch',moduleSlug:'commerce',userID,roles,scopes:['profile:read']}).setProtectedHeader({alg:'HS256'}).setIssuer('https://portal.test').setAudience('commerce').setSubject(`user:${userID}`).setJti(randomUUID()).setIssuedAt().setExpirationTime('60s').sign(new TextEncoder().encode(process.env.PORTAL_LAUNCH_SECRET));
  const cookie=await consumePortalLaunch(jwt);
  return {cookie,actor:await actor(new Request('http://test',{headers:{cookie:`rg_commerce_session=${cookie}`}}))};
}
const ctx=(...path:string[])=>({params:Promise.resolve({path})});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();rmSync(assetPath,{force:true})});

describe('suggested-price PDF and Portal provenance',()=>{
  it('calculates nonstacking tier prices with a fee-grossed cost floor',()=>{
    expect(floorMinor(8700,0,290,30)).toBe(Math.ceil(8730/.971));
    expect(tierPrice(10000,250,9000)).toBe(9750);
    expect(tierPrice(10000,2500,9000)).toBe(9000);
    expect(()=>floorMinor(100,0,10000,0)).toThrow();
  });
  it('requires a fresh signed Portal session for free claim and guards the private download',async()=>{
    setup();
    const guest:Actor={kind:'guest',key:'guest:one',roles:[],scopes:[]};
    await expect(createQuote(guest,{productId:FIELD_GUIDE_ID,amountMinor:0})).rejects.toMatchObject({code:'PORTAL_LOGIN_REQUIRED'});
    const {actor:member,cookie}=await launch();
    expect(member.portalAuthenticated).toBe(true);expect(member.portalMember).toBe(true);
    const q=await createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:0});
    expect(q).toMatchObject({status:'ready_free',finalMinor:0,discountBps:0});
    const grant=freeClaim(member,q.id);expect(grant).toMatchObject({status:'active'});
    expect(freeClaim(member,q.id).grantId).toBe(grant.grantId);
    const secondQuote=await createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:0});
    expect(freeClaim(member,secondQuote.id).grantId).toBe(grant.grantId);
    expect(digitalLibrary(member)[0].downloadUrl).toContain(grant.grantId);
    const file=download(member,grant.grantId);expect(file.status).toBe(200);expect(Buffer.from(await file.arrayBuffer())).toEqual(asset);
    const {actor:other}=await launch([]);
    expect(()=>download(other,grant.grantId)).toThrowError(expect.objectContaining({status:404}));
    expect(()=>freeClaim(other,q.id)).toThrowError(expect.objectContaining({status:404}));
    const otherQuote=await createQuote(other,{productId:FIELD_GUIDE_ID,amountMinor:0});
    expect(freeClaim(other,otherQuote.id).grantId).not.toBe(grant.grantId);
    db().query("UPDATE digital_grants SET status='revoked' WHERE id=?1",[grant.grantId]);
    const thirdQuote=await createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:0});
    expect(freeClaim(member,thirdQuote.id)).toEqual({grantId:grant.grantId,status:'revoked'});
    expect(()=>download(member,grant.grantId)).toThrowError(expect.objectContaining({status:404}));
    db().query("UPDATE sessions SET portal_authenticated_until=datetime(CURRENT_TIMESTAMP,'-1 minute') WHERE user_id=?1",[member.userId]);
    const stale=await actor(new Request('http://test',{headers:{cookie:`rg_commerce_session=${cookie}`}}));
    expect(stale.portalAuthenticated).toBe(false);
  });
  it('does not grant paid suggested-price access, and blocks amounts below processing cost',async()=>{
    setup();const {actor:member}=await launch();
    const paid=await createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:500});
    expect(paid).toMatchObject({status:'paid_checkout_unavailable',finalMinor:500,discountBps:0});
    expect(paid).not.toHaveProperty('floorMinor');
    expect(()=>freeClaim(member,paid.id)).toThrowError(expect.objectContaining({status:404}));
    const tiny=await createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:1});
    expect(tiny.status).toBe('below_payment_cost');
    const q=await createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:0});
    writeFileSync(assetPath,Buffer.from('%PDF-1.7\nchanged'.repeat(15)));
    expect(()=>freeClaim(member,q.id)).toThrowError(expect.objectContaining({code:'FREE_CLAIM_NOT_READY'}));
  });
  it('keeps other preview writes blocked and exposes only narrow POC routes',async()=>{
    setup();const session=await launch();
    const headers={origin:'http://test',cookie:`rg_commerce_session=${session.cookie}`};
    const quote=await apiPost(new NextRequest('http://test/api/v1/pricing/quotes',{method:'POST',headers,body:JSON.stringify({productId:FIELD_GUIDE_ID,amountMinor:0})}),ctx('pricing','quotes'));
    expect(quote.status).toBe(201);
    const grant=await apiPost(new NextRequest('http://test/api/v1/digital/free-claims',{method:'POST',headers,body:JSON.stringify({quoteId:(await quote.json()).id})}),ctx('digital','free-claims'));
    expect(grant.status).toBe(201);
    const list=await apiGet(new NextRequest('http://test/api/v1/digital/library',{headers}),ctx('digital','library'));
    expect((await list.json()).items).toHaveLength(1);
    const blocked=await apiPost(new NextRequest('http://test/api/v1/checkouts',{method:'POST',headers,body:'{}'}),ctx('checkouts'));
    expect(blocked.status).toBe(403);expect((await blocked.json()).error.code).toBe('PREVIEW_READ_ONLY');
  });
  it('uses each exact Shopify variant and verified cost; unknown or expired cost never discounts',async()=>{
    setup();vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','private');
    const variant=`gid://shopify/ProductVariant/${Date.now()}`;
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({data:{products:{edges:[{node:{id:'gid://shopify/Product/1',handle:'polo',title:'Polo',description:'',productType:'Shirts',featuredImage:{url:''},variants:{edges:[{node:{id:variant,title:'XL',availableForSale:true,price:{amount:'100.00',currencyCode:'USD'}}}]}}}],pageInfo:{hasNextPage:false,endCursor:null}}}})}));
    const {actor:member}=await launch(['member']);
    const absent=await createQuote(member,{productId:'polo',variantId:variant});expect(absent).toMatchObject({status:'cost_unverified',finalMinor:null});
    db().query("INSERT INTO verified_variant_costs(variant_id,currency,production_minor,handling_minor,payment_fee_bps,payment_fee_fixed_minor,buyer_shipping_verified,source,verified_at,expires_at) VALUES(?1,'USD',8700,0,290,30,1,'provider quote',CURRENT_TIMESTAMP,datetime(CURRENT_TIMESTAMP,'+1 day'))",[variant]);
    const quoted=await createQuote(member,{productId:'polo',variantId:variant});
    expect(quoted.discountBps).toBe(2500);expect(quoted.finalMinor).toBe(floorMinor(8700,0,290,30));
    expect(quoted).not.toHaveProperty('floorMinor');
    const portalOnly=await createQuote({...member,portalMember:false},{productId:'polo',variantId:variant});expect(portalOnly.finalMinor).toBe(9750);
    const guest=await createQuote({kind:'guest',key:'guest:two',roles:[],scopes:[]},{productId:'polo',variantId:variant});expect(guest.finalMinor).toBe(10000);
    db().query("UPDATE verified_variant_costs SET expires_at=datetime(CURRENT_TIMESTAMP,'-1 minute') WHERE variant_id=?1",[variant]);
    expect((await createQuote(member,{productId:'polo',variantId:variant})).status).toBe('cost_unverified');
  });
  it('builds a Shopify draft order with an exact variant price override, while the adapter stays disabled by default',async()=>{
    await expect(createDigitalDraftOrder('gid://shopify/ProductVariant/1',500)).rejects.toMatchObject({code:'PAID_CHECKOUT_DISABLED'});
    vi.stubEnv('ENABLE_SHOPIFY_DRAFT_ORDER_POC','true');vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');vi.stubEnv('SHOPIFY_ADMIN_ACCESS_TOKEN','test-admin-secret');
    const fetcher=vi.fn().mockResolvedValue({ok:true,json:async()=>({data:{draftOrderCreate:{draftOrder:{id:'gid://shopify/DraftOrder/1',invoiceUrl:'https://example.myshopify.com/123/invoices/abc'},userErrors:[]}}})});
    vi.stubGlobal('fetch',fetcher);
    expect(await createDigitalDraftOrder('gid://shopify/ProductVariant/1',500)).toMatchObject({id:'gid://shopify/DraftOrder/1'});
    const body=JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.variables.input).toEqual({lineItems:[{variantId:'gid://shopify/ProductVariant/1',quantity:1,priceOverride:{amount:'5.00',currencyCode:'USD'}}],acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false});
    expect(fetcher.mock.calls[0][1].headers['X-Shopify-Access-Token']).toBe('test-admin-secret');
  });
  it('shows a distinct PDF listing and explicit physical-catalog degradation when Shopify fails',async()=>{
    setup();vi.stubEnv('CATALOG_PROVIDER','shopify');vi.stubEnv('SHOPIFY_STORE_DOMAIN','example.myshopify.com');vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','private');
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('upstream down')));
    const degraded=await apiGet(new NextRequest('http://test/api/v1/catalog/products'),ctx('catalog','products'));
    expect(degraded.status).toBe(200);
    const data=await degraded.json();expect(data.items.map((x:{id:string})=>x.id)).toContain(FIELD_GUIDE_ID);
    expect(data.degraded).toMatchObject({shopifyUnavailable:true});
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({data:{products:{edges:[],pageInfo:{hasNextPage:false,endCursor:null}}}})}));
    const healthy=await apiGet(new NextRequest('http://test/api/v1/catalog/products'),ctx('catalog','products'));
    expect((await healthy.json()).degraded).toBeNull();
  });
  it('requires Portal and a checksum-valid file before promising free claims; validates the optional sign-in URL and suggested price',async()=>{
    setup();
    expect(publicConfig().freeClaimReady).toBe(true);
    expect(publicConfig().portalAuthEnabled).toBe(true);
    vi.stubEnv('ENABLE_PORTAL_AUTH_IN_PREVIEW','false');
    expect(publicConfig().portalAuthEnabled).toBe(false);
    expect(publicConfig().freeClaimReady).toBe(false);
    vi.stubEnv('ENABLE_PORTAL_AUTH_IN_PREVIEW','true');
    expect(fieldGuideProduct().body.image).toBe('/field-guide-cover.png');
    vi.stubEnv('FIELD_GUIDE_SUGGESTED_MINOR','725');
    expect(suggestedMinor()).toBe(725);expect(fieldGuideProduct().body.description).toContain('$7.25');
    vi.stubEnv('FIELD_GUIDE_SUGGESTED_MINOR','7.5');expect(suggestedMinor).toThrow();vi.stubEnv('FIELD_GUIDE_SUGGESTED_MINOR','500');
    vi.stubEnv('PORTAL_LAUNCH_URL','https://portal.test/commerce');expect(trustedPortalLaunchUrl()).toBe('https://portal.test/commerce');
    vi.stubEnv('PORTAL_LAUNCH_URL','https://evil.example/commerce');expect(trustedPortalLaunchUrl()).toBeNull();
    vi.stubEnv('PORTAL_LAUNCH_URL','http://portal.test/commerce');expect(trustedPortalLaunchUrl()).toBeNull();
    vi.stubEnv('DIGITAL_FIELD_GUIDE_SHA256','invalid');
    expect(publicConfig().freeClaimReady).toBe(false);
    expect(fieldGuideProduct().body.description).toContain('await Portal and file setup');
    const {actor:member}=await launch();
    await expect(createQuote(member,{productId:FIELD_GUIDE_ID,amountMinor:0})).rejects.toMatchObject({code:'FREE_CLAIM_NOT_READY'});
  });
  it('upgrades a v1 SQLite database to v2 before reporting healthy',()=>{
    const path=`/tmp/raidguild-v1-upgrade-${process.pid}-${randomUUID()}.sqlite`;
    const fresh=new Database(path);
    try{
      fresh.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
      fresh.exec(readFileSync('sql/001_sqlite.sql','utf8'));
      fresh.exec('INSERT INTO schema_migrations(version) VALUES(1)');
    }finally{fresh.close()}
    db().end();vi.stubEnv('SQLITE_PATH',path);
    try{
      expect(healthySchema()).toBe(false);
      migrate();expect(healthySchema()).toBe(true);
      expect(db().query("SELECT name FROM pragma_table_info('sessions') WHERE name='portal_member_until'").rowCount).toBe(1);
    }finally{db().end();rmSync(path,{force:true})}
  });
});
