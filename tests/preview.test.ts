import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { appMode, assertPreviewReadOnly, publicConfig } from '../src/lib/config';
import { shopifyCatalog, shopifyProduct } from '../src/lib/shopify';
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
