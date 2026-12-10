import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { appMode, assertPreviewReadOnly, publicConfig } from '../src/lib/config';
import { shopifyCatalog, shopifyProduct, safeProductHtml } from '../src/lib/shopify';
import { workOnce } from '../src/lib/worker';
import { GET as portalCallback } from '../src/app/portal/callback/route';
import { GET as apiGet, POST as apiPost, PATCH as apiPatch } from '../src/app/api/v1/[...path]/route';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const preview = () => { vi.stubEnv('APP_MODE','preview'); vi.stubEnv('ENABLE_DEMO_PERSONAS','false'); };
const product = (handle='polo') => ({ id:'gid://shopify/Product/1', handle, title:'Guild polo', description:'Small logo', productType:'Shirts', featuredImage:{url:'https://cdn.shopify.com/polo.jpg'}, variants:{edges:[{node:{id:'gid://shopify/ProductVariant/1',title:'XL',availableForSale:true,price:{amount:'27.26',currencyCode:'USD'}}},{node:{id:'gid://shopify/ProductVariant/2',title:'L',availableForSale:false,price:{amount:'25.00',currencyCode:'USD'}}}]}});
const response = (edges: unknown[], hasNextPage=false, endCursor: string | null=null) => ({ ok:true, json:async()=>({data:{products:{edges,pageInfo:{hasNextPage,endCursor}}}}) });

describe('preview boundaries', () => {
  it('blocks all API writes before actor or database lookup', async () => {
    preview();
    for(const [method,route] of [['POST','submissions'],['PATCH','submissions/one'],['POST','demo/session'],['POST','carts'],['POST','entitlements/check'],['POST','session/logout']] as const){
      const req = new NextRequest(`https://preview.example/api/v1/${route}`,{method,headers:{authorization:'Bearer token',origin:'https://preview.example'}});
      const path=route.split('/');
      const result=await (method==='POST'?apiPost:apiPatch)(req,{params:Promise.resolve({path})});
      expect(result.status).toBe(403);
      expect((await result.json()).error.code).toBe('PREVIEW_READ_ONLY');
    }
  });
  it('keeps finance mutations closed when only the physical test flag is enabled', async () => {
    preview();vi.stubEnv('ENABLE_PHYSICAL_TEST_CHECKOUT','true');vi.stubEnv('ENABLE_DIGITAL_POC','false');
    const req=new NextRequest('https://preview.example/api/v1/finance/statements',{method:'POST',headers:{authorization:'Bearer token',origin:'https://preview.example'}});
    const result=await apiPost(req,{params:Promise.resolve({path:['finance','statements']})});
    expect(result.status).toBe(403);
    expect((await result.json()).error.code).toBe('PREVIEW_READ_ONLY');
  });
  it('blocks Portal launch and worker before any side effects', async () => {
    preview();
    const res=await portalCallback(new Request('https://preview.example/portal/callback?token=fake'));
    expect(res.status).toBe(403);
    expect(workOnce).toThrowError(expect.objectContaining({code:'PREVIEW_READ_ONLY'}));
  });
  it('never exposes storefront token in config', () => {
    preview(); vi.stubEnv('CATALOG_PROVIDER','shopify'); vi.stubEnv('SHOPIFY_STORE_DOMAIN','test.myshopify.com'); vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','private-secret');
    expect(publicConfig()).toMatchObject({mode:'preview',shopifyConfigured:true,checkoutEnabled:false,submissionsEnabled:false});
    expect(JSON.stringify(publicConfig())).not.toContain('private-secret');
  });
  it('refuses an unrecognized app mode', () => { vi.stubEnv('APP_MODE','unknown'); expect(appMode).toThrow(); expect(assertPreviewReadOnly).toThrow(); });
});

describe('Shopify read-only Storefront adapter', () => {
  const configured=()=>{vi.stubEnv('SHOPIFY_STORE_DOMAIN','test-shop.myshopify.com');vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','private-secret')};
  it('filters and sorts catalog results through the public API', async () => {
    preview(); configured(); vi.stubEnv('CATALOG_PROVIDER','shopify');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([{node:product('polo')},{node:{...product('comic'),title:'Guild comic',productType:'Digital downloads'}}])));
    const result=await apiGet(new NextRequest('https://preview.example/api/v1/catalog/products?q=comic&type=digital&sort=title'),{params:Promise.resolve({path:['catalog','products']})});
    expect(result.status).toBe(200);
    expect((await result.json()).items.map((item:{slug:string})=>item.slug)).toEqual(['comic']);
    const invalid=await apiGet(new NextRequest('https://preview.example/api/v1/catalog/products?sort=bogus'),{params:Promise.resolve({path:['catalog','products']})});
    expect(invalid.status).toBe(422);
  });
  it('filters explicit editorial categories and exposes them in catalog responses', async () => {
    preview(); configured(); vi.stubEnv('CATALOG_PROVIDER','shopify');
    const hoodie={...product('hoodie'),id:'gid://shopify/Product/15469772210308',title:'Guild hoodie'};
    const glass={...product('glass'),id:'gid://shopify/Product/15478713417860',title:'Guild pint glass',productType:'Drinkware'};
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([{node:hoodie},{node:glass}])));
    const result=await apiGet(new NextRequest('https://preview.example/api/v1/catalog/products?category=drinkware'),{params:Promise.resolve({path:['catalog','products']})});
    expect(result.status).toBe(200);
    expect((await result.json()).items).toMatchObject([{id:glass.id,category:'drinkware'}]);
    const invalid=await apiGet(new NextRequest('https://preview.example/api/v1/catalog/products?category=not-real'),{params:Promise.resolve({path:['catalog','products']})});
    expect(invalid.status).toBe(422);
  });
  it('finds new shirts with both Apparel and Physical goods selected', async () => {
    preview(); configured(); vi.stubEnv('CATALOG_PROVIDER','shopify');
    const shirt={...product('queen-raida-tee-dark'),id:'gid://shopify/Product/15578531233924',title:'Queen Raida Tee — Dark',productType:'T-SHIRT'};
    const digital={...product('digital-guide'),id:'gid://shopify/Product/999',productType:'Digital download',metafields:[{namespace:'commerce',key:'category',value:'apparel'}]};
    const fetcher=vi.fn().mockResolvedValue(response([{node:shirt},{node:digital}]));
    vi.stubGlobal('fetch',fetcher);
    const get=async(suffix:string)=>{
      const result=await apiGet(new NextRequest(`https://preview.example/api/v1/catalog/products${suffix}`),{params:Promise.resolve({path:['catalog','products']})});
      expect(result.status).toBe(200);
      return (await result.json()).items;
    };
    expect((await get('?category=apparel')).map((item:{id:string})=>item.id)).toContain(shirt.id);
    expect((await get('?type=physical')).map((item:{id:string})=>item.id)).toContain(shirt.id);
    expect(await get('?category=apparel&type=physical')).toMatchObject([{id:shirt.id,category:'apparel',body:{type:'physical'}}]);
    const detail=await apiGet(new NextRequest('https://preview.example/api/v1/catalog/products/queen-raida-tee-dark'),{params:Promise.resolve({path:['catalog','products','queen-raida-tee-dark']})});
    expect(detail.status).toBe(200);
    expect((await detail.json()).category).toBe('apparel');
    expect(JSON.parse(fetcher.mock.calls[0][1].body).query).toContain('key: "category"');
  });
  it('normalizes availability, variant prices and currency, including pagination', async () => {
    configured();
    const fetcher=vi.fn().mockResolvedValueOnce(response([{node:product()}],true,'cursor1')).mockResolvedValueOnce(response([{node:product('comic')}])) ;
    vi.stubGlobal('fetch',fetcher);
    const catalog=await shopifyCatalog();
    expect(catalog).toHaveLength(2);
    expect(catalog[0]).toMatchObject({slug:'polo',source:'shopify',body:{priceMinor:2726,currency:'USD',variants:[{available:true,priceMinor:2726},{available:false,priceMinor:2500}]}});
    expect(fetcher.mock.calls[0][0]).toBe('https://test-shop.myshopify.com/api/2026-10/graphql.json');
    expect(fetcher.mock.calls[0][1].headers['Shopify-Storefront-Private-Token']).toBe('private-secret');
    expect(JSON.parse(fetcher.mock.calls[1][1].body).variables.after).toBe('cursor1');
  });
  it('returns gallery views, variant image and allowed structured details for one product', async () => {
    configured();
    const base=product();
    const enriched={...base,descriptionHtml:'<h2>Guild polo</h2><p>Front and back views.</p>',
      featuredImage:{url:'https://cdn.shopify.com/front.jpg',altText:'Front',width:800,height:900},
      images:{edges:[{node:{url:'https://cdn.shopify.com/front.jpg',altText:'Front'}},{node:{url:'https://cdn.shopify.com/back.jpg',altText:'Back'}}]},
      metafields:[{namespace:'commerce',key:'materials',value:'Cotton'},{namespace:'commerce',key:'creator',value:'RaidGuild'},{namespace:'private',key:'secret',value:'do not expose'}],
      variants:{edges:[{node:{...base.variants.edges[0].node,image:{url:'https://cdn.shopify.com/back.jpg',altText:'Back in black'}}}]}};
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([{node:enriched}])));
    const result=await shopifyProduct('polo');
    expect(result.body.images).toEqual([{url:'https://cdn.shopify.com/front.jpg',alt:'Front',width:800,height:900},{url:'https://cdn.shopify.com/back.jpg',alt:'Back'}]);
    expect(result.body.variants[0].image).toMatchObject({alt:'Back in black'});
    expect(result.body.descriptionHtml).toContain('<h2>Guild polo</h2>');
    expect(result.body.details).toEqual({materials:'Cotton',creator:'RaidGuild'});
    expect(JSON.stringify(result)).not.toContain('do not expose');
  });
  it('exposes a complete HTTPS companion in catalog and detail, and omits unsafe links', async () => {
    configured();
    const fields=(url:string)=>[
      {namespace:'commerce',key:'companion_title',value:'Chance Pint'},
      {namespace:'commerce',key:'companion_description',value:'Games and templates for the glass.'},
      {namespace:'commerce',key:'companion_url',value:url}
    ];
    const fetcher=vi.fn().mockResolvedValueOnce(response([{node:{...product(),metafields:fields('https://portal-artifacts-production.up.railway.app/chance-pint/')}}]))
      .mockResolvedValueOnce(response([{node:{...product(),metafields:fields('https://portal-artifacts-production.up.railway.app/chance-pint/')}}]))
      .mockResolvedValueOnce(response([{node:{...product(),metafields:fields('https://user:password@example.com/unsafe')}}]))
      .mockResolvedValueOnce(response([{node:{...product(),metafields:fields('http://example.com/unsafe')}}]));
    vi.stubGlobal('fetch',fetcher);
    const companion={title:'Chance Pint',description:'Games and templates for the glass.',url:'https://portal-artifacts-production.up.railway.app/chance-pint/'};
    expect((await shopifyCatalog())[0].body.companion).toEqual(companion);
    expect((await shopifyProduct('polo')).body.companion).toEqual(companion);
    expect((await shopifyProduct('polo')).body.companion).toBeUndefined();
    expect((await shopifyProduct('polo')).body.companion).toBeUndefined();
    expect(JSON.parse(fetcher.mock.calls[0][1].body).query).toContain('companion_url');
  });
  it('loads all variants for detail while marking catalog previews as partial', async () => {
    configured();
    const first={...product(),variants:{edges:Array.from({length:100},(_,i)=>({node:{id:`gid://shopify/ProductVariant/${i+1}`,title:`Size ${i+1}`,availableForSale:true,price:{amount:'35.00',currencyCode:'USD'}}})),pageInfo:{hasNextPage:true,endCursor:'variant-cursor-100'}}};
    const last={id:first.id,variants:{edges:[{node:{id:'gid://shopify/ProductVariant/101',title:'Size 101',availableForSale:true,price:{amount:'36.00',currencyCode:'USD'}}}],pageInfo:{hasNextPage:false,endCursor:'variant-cursor-101'}}};
    const fetcher=vi.fn().mockResolvedValueOnce(response([{node:first}])).mockResolvedValueOnce({ok:true,json:async()=>({data:{node:last}})});
    vi.stubGlobal('fetch',fetcher);
    const detail=await shopifyProduct('polo');
    expect(detail.body.variants).toHaveLength(101);
    expect(detail.body.variantsTruncated).toBe(false);
    expect(detail.body.variants[100]).toMatchObject({id:'gid://shopify/ProductVariant/101',priceMinor:3600});
    expect(JSON.parse(fetcher.mock.calls[1][1].body).variables).toEqual({id:first.id,after:'variant-cursor-100'});
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([{node:first}])));
    expect((await shopifyCatalog())[0].body.variantsTruncated).toBe(true);
  });
  it('removes unsafe markup and links while retaining editorial HTML', () => {
    const sanitized=safeProductHtml('<h2>Story</h2><p onclick="alert(1)">Safe <strong>detail</strong><script>alert(2)</script><img src=x onerror=alert(3)><a href="javascript:alert(4)" onclick="x">bad link</a><a href="https://example.com/?x=1&y=2">good link</a></p><style>evil</style>');
    expect(sanitized).toContain('<h2>Story</h2>');
    expect(sanitized).toContain('<strong>detail</strong>');
    expect(sanitized).toContain('href="https://example.com/?x=1&amp;y=2"');
    for (const forbidden of ['onclick','onerror','javascript:','<script','alert(2)','<img','<style','evil']) expect(sanitized).not.toContain(forbidden);
  });
  it('returns empty catalog without making up demo products', async () => { configured(); vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([]))); expect(await shopifyCatalog()).toEqual([]); });
  it('uses exact handle lookup and 404 for a missing product', async () => {
    configured(); vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response([{node:product('polo')}])));
    expect((await shopifyProduct('polo')).body.title).toBe('Guild polo');
    await expect(shopifyProduct('wrong')).rejects.toMatchObject({status:404});
  });
  it('resolves a product ID returned by the public catalog API', async () => {
    preview(); configured(); vi.stubEnv('CATALOG_PROVIDER','shopify');
    const fetcher=vi.fn()
      .mockResolvedValueOnce(response([{node:product('polo')}] ))
      .mockResolvedValueOnce({ok:true,json:async()=>({data:{node:product('polo')}})});
    vi.stubGlobal('fetch',fetcher);
    const catalog=await apiGet(new NextRequest('https://preview.example/api/v1/catalog/products'),{params:Promise.resolve({path:['catalog','products']})});
    const id=(await catalog.json()).items[0].id as string;
    const detail=await apiGet(new NextRequest(`https://preview.example/api/v1/catalog/products/${encodeURIComponent(id)}`),{params:Promise.resolve({path:['catalog','products','gid:','shopify','Product','1']})});
    expect(detail.status).toBe(200);
    expect((await detail.json()).id).toBe(id);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).variables.id).toBe(id);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('rejects malformed product IDs before contacting Shopify', async () => {
    configured(); const fetcher=vi.fn(); vi.stubGlobal('fetch',fetcher);
    await expect(shopifyProduct('gid://shopify/Product/not-a-number')).rejects.toMatchObject({status:404});
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('fails closed on missing token, untrusted hostname, API errors and upstream outage', async () => {
    vi.stubEnv('SHOPIFY_STORE_DOMAIN','test-shop.myshopify.com');
    await expect(shopifyCatalog()).rejects.toMatchObject({code:'SHOPIFY_NOT_CONFIGURED'});
    vi.stubEnv('SHOPIFY_STOREFRONT_PRIVATE_TOKEN','private-secret'); vi.stubEnv('SHOPIFY_STORE_DOMAIN','evil.example');
    await expect(shopifyCatalog()).rejects.toMatchObject({code:'SHOPIFY_INVALID_CONFIGURATION'});
    vi.stubEnv('SHOPIFY_STORE_DOMAIN','test-shop.myshopify.com');
    vi.stubEnv('SHOPIFY_API_VERSION','2027-01');
    await expect(shopifyCatalog()).rejects.toMatchObject({code:'SHOPIFY_INVALID_CONFIGURATION'});
    vi.stubEnv('SHOPIFY_API_VERSION','2026-10');
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({errors:[{message:'private upstream detail'}]})}));
    await expect(shopifyCatalog()).rejects.toMatchObject({code:'SHOPIFY_INVALID_RESPONSE'});
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('secret network detail')));
    await expect(shopifyCatalog()).rejects.toMatchObject({code:'SHOPIFY_UNAVAILABLE'});
  });
});
