import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {NextRequest} from 'next/server';
import {db,migrate,tx} from '../src/lib/db';
import {canonicalHash,createSession,type Actor} from '../src/lib/security';
import {saveStorefrontSettings,storefrontSettings} from '../src/lib/storefront-settings';
import {publicProductAllowed,storePreset} from '../src/lib/store-presets';
import {GET,PATCH} from '../src/app/api/v1/[...path]/route';

const manager:Actor={key:'user:store_manager',userId:'store_manager',kind:'user',roles:['manager'],scopes:[]};
const creator:Actor={key:'user:store_creator',userId:'store_creator',kind:'user',roles:['creator'],scopes:[]};
const hoodie={id:'gid://shopify/Product/15469772210308',body:{image:'https://example.com/front.png',images:[{url:'https://example.com/back.png'}]}};
const path=['manage','storefront'];
const ctx={params:Promise.resolve({path})};
const directory=mkdtempSync(join(tmpdir(),'commerce-storefront-test-'));
let session='';

beforeAll(()=>{
  db().end();vi.stubEnv('SQLITE_PATH',join(directory,'test.sqlite'));vi.stubEnv('APP_MODE','preview');vi.stubEnv('APP_ORIGIN','https://preview.example');vi.stubEnv('STORE_PRESET','raidguild');vi.stubEnv('CATALOG_PROVIDER','local');
  migrate();
  db().query("INSERT INTO users(id,display_name) VALUES('store_manager','Manager'),('store_creator','Creator')");
  db().query("INSERT INTO role_assignments(user_id,role) VALUES('store_manager','manager'),('store_creator','creator')");
  const product={title:'Guild polo',description:'Existing Guild product',type:'physical',priceMinor:3000,currency:'USD',image:'/crossed-swords.svg',rightsConfirmed:true};
  db().query("INSERT INTO offerings(id,creator_id,slug,status,current_revision,approved_revision,published_revision) VALUES('demo_polo','store_creator','polo','published',1,1,1)");
  db().query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES(?1,1,?2,?3)',['demo_polo',product,canonicalHash(product)]);
  session=tx(sql=>createSession(sql,'store_manager'));
});
afterAll(()=>{db().end();vi.unstubAllEnvs();rmSync(directory,{recursive:true,force:true})});

describe('versioned storefront settings',()=>{
  it('validates preset selection and keeps neutral copy and visibility separate',()=>{
    expect(storePreset()).toMatchObject({version:1,id:'raidguild',brand:{name:'RaidGuild'}});
    vi.stubEnv('STORE_PRESET','neutral');
    expect(storePreset().copy.showBounty).toBe(false);
    expect(JSON.stringify(storePreset())).not.toMatch(/RaidGuild|Guild/);
    expect(publicProductAllowed(hoodie.id)).toBe(false);
    vi.stubEnv('STORE_PRESET','unknown');
    expect(storePreset).toThrow(/STORE_PRESET/);
    vi.stubEnv('STORE_PRESET','raidguild');
  });
  it('seeds exactly once, then preserves an intentionally empty selection',()=>{
    expect(storefrontSettings().slots.map(slot=>slot.productId)).toEqual(['demo_hoodie','demo_field-guide','demo_pint-glass']);
    expect(tx(sql=>saveStorefrontSettings(sql,manager,{expectedRevision:1,slots:[]},[]))).toMatchObject({revision:2,slots:[]});
    migrate();expect(storefrontSettings()).toMatchObject({revision:2,slots:[]});
  });
  it('requires human manager, current revision, distinct visible products and gallery photos',()=>{
    const change={expectedRevision:2,slots:[{productId:hoodie.id,galleryImageUrl:'https://example.com/back.png'}]};
    expect(()=>tx(sql=>saveStorefrontSettings(sql,creator,change,[hoodie]))).toThrowError(expect.objectContaining({code:'MANAGER_REQUIRED'}));
    expect(()=>tx(sql=>saveStorefrontSettings(sql,manager,{...change,expectedRevision:1},[hoodie]))).toThrowError(expect.objectContaining({code:'STALE_REVISION'}));
    expect(()=>tx(sql=>saveStorefrontSettings(sql,manager,{...change,slots:[change.slots[0],change.slots[0]]},[hoodie]))).toThrowError(expect.objectContaining({code:'INVALID_STOREFRONT_SETTINGS'}));
    expect(()=>tx(sql=>saveStorefrontSettings(sql,manager,{...change,slots:[{productId:'missing'}]},[hoodie]))).toThrowError(expect.objectContaining({code:'FEATURE_PRODUCT_NOT_VISIBLE'}));
    expect(()=>tx(sql=>saveStorefrontSettings(sql,manager,{...change,slots:[{productId:hoodie.id,galleryImageUrl:'https://evil.example/image.png'}]},[hoodie]))).toThrowError(expect.objectContaining({code:'FEATURE_IMAGE_NOT_IN_GALLERY'}));
    expect(tx(sql=>saveStorefrontSettings(sql,manager,change,[hoodie]))).toMatchObject({revision:3,slots:change.slots});
  });
  it('skips missing products and clears a stale gallery override in public results only',async()=>{
    db().query("INSERT INTO storefront_feature_slots(position,product_id,gallery_image_url) VALUES(2,'demo_polo','https://example.com/removed.png')");
    const response=await GET(new NextRequest('https://preview.example/api/v1/storefront'),{params:Promise.resolve({path:['storefront']})});
    expect((await response.json()).slots).toEqual([{productId:'demo_polo',galleryImageUrl:null}]);
    expect(storefrontSettings().slots).toHaveLength(2);
  });
  it('filters Guild references from the neutral public endpoint and its catalog',async()=>{
    const guildCatalog=await GET(new NextRequest('https://preview.example/api/v1/catalog/products'),{params:Promise.resolve({path:['catalog','products']})});
    expect((await guildCatalog.json()).items).toMatchObject([{id:'demo_polo'}]);
    vi.stubEnv('STORE_PRESET','neutral');
    const publicState=await GET(new NextRequest('https://preview.example/api/v1/storefront'),{params:Promise.resolve({path:['storefront']})});
    expect((await publicState.json()).slots).toEqual([]);
    const catalog=await GET(new NextRequest('https://preview.example/api/v1/catalog/products'),{params:Promise.resolve({path:['catalog','products']})});
    expect((await catalog.json()).items).toEqual([]);
    const detail=await GET(new NextRequest('https://preview.example/api/v1/catalog/products/polo'),{params:Promise.resolve({path:['catalog','products','polo']})});
    expect(detail.status).toBe(404);
    vi.stubEnv('STORE_PRESET','raidguild');
  });
  it('requires an exact browser origin and a human manager on the API',async()=>{
    const guest=await GET(new NextRequest('https://preview.example/api/v1/manage/storefront'),ctx);
    expect(guest.status).toBe(403);
    const noOrigin=await PATCH(new NextRequest('https://preview.example/api/v1/manage/storefront',{method:'PATCH',headers:{cookie:`rg_commerce_session=${session}`,'Idempotency-Key':'settings-origin-test','Content-Type':'application/json'},body:JSON.stringify({expectedRevision:3,slots:[]})}),ctx);
    expect(noOrigin.status).toBe(403);
    const request=()=>new NextRequest('https://preview.example/api/v1/manage/storefront',{method:'PATCH',headers:{cookie:`rg_commerce_session=${session}`,origin:'https://preview.example','Idempotency-Key':'settings-replay-test','Content-Type':'application/json'},body:JSON.stringify({expectedRevision:3,slots:[]})});
    const first=await PATCH(request(),ctx);expect(first.status).toBe(200);expect((await first.json()).revision).toBe(4);
    const replay=await PATCH(request(),ctx);expect(replay.status).toBe(200);expect((await replay.json()).revision).toBe(4);
  });
});
