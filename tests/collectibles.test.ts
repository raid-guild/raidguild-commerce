import Database from 'better-sqlite3';
import {NextRequest} from 'next/server';
import {GET,POST,DELETE} from '../src/app/api/v1/[...path]/route';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {db,tx} from '../src/lib/db';
import {hash,type Actor} from '../src/lib/security';
import {optInCollectible,ownedCheckout,queuePaidCollectible,collectibleView,publicCollectible} from '../src/lib/collectibles';
import {collectibleConfig,DEFAULT_SEPOLIA_RPC,collectibleReadiness,COLLECTIBLE_DISCLAIMER_VERSION} from '../src/lib/collectible-config';
import {prepareArtwork,receiptSvg} from '../src/lib/collectible-artwork';
import {rmSync,readFileSync} from 'node:fs';
const address='0x2222222222222222222222222222222222222222';
function fixture(status='pending',actorKey='guest:'+hash('nft-cookie')){
 const id='nft-test-'+randomUUID();
 db().query("INSERT INTO price_quotes(id,actor_key,product_id,currency,base_minor,discount_bps,final_minor,status,snapshot,expires_at) VALUES(?1,?2,'nft-product','USD',3500,0,3500,'ready_paid','{}','2036-01-01')",[id,actorKey]);
 db().query("INSERT INTO checkout_attempts(id,quote_id,actor_key,email,product_id,asset_sha256,variant_id,amount_minor,currency,status,checkout_mode,product_snapshot) VALUES(?1,?1,?2,'nft@example.com','nft-product','test','variant',3500,'USD',?3,'shopify_test',?4)",[id,actorKey,status,{productTitle:'Test product',variantTitle:'XL',image:'/field-guide-cover.png'}]);return id;
}
const actor:Actor={kind:'guest',key:'guest:'+hash('nft-cookie'),roles:[],scopes:[]};
const consent={recipient:address,confirmed:true,disclaimerVersion:COLLECTIBLE_DISCLAIMER_VERSION};
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
describe('optional collectible ownership and privacy',()=>{
 it('defaults only Sepolia to public RPC and preserves explicit overrides',()=>{
  vi.stubEnv('NFT_CHAIN_ID','11155111');vi.stubEnv('NFT_RPC_URL','');
  expect(collectibleConfig().rpc).toBe(DEFAULT_SEPOLIA_RPC);
  expect(collectibleReadiness()).not.toContain('NFT_RPC_NOT_CONFIGURED');
  vi.stubEnv('NFT_RPC_URL','https://private.example/rpc');expect(collectibleConfig().rpc).toBe('https://private.example/rpc');
  vi.stubEnv('NFT_RPC_URL','');vi.stubEnv('NFT_CHAIN_ID','31337');expect(collectibleConfig().rpc).toBe('');
  expect(readFileSync('scripts/deploy-receipt.mjs','utf8')).toContain(DEFAULT_SEPOLIA_RPC);
 });
 it('retains opt-in pending setup; rejects invalid consent without changing checkout',()=>{
  vi.stubEnv('ENABLE_NFT_RECEIPTS','true');const id=fixture();
  expect(()=>tx(sql=>optInCollectible(sql,actor,id,{...consent,confirmed:false}))).toThrow();
  expect(db().query('SELECT status FROM checkout_attempts WHERE id=?1',[id]).rows[0].status).toBe('pending');
  tx(sql=>optInCollectible(sql,actor,id,consent));const out=collectibleView(id);
  expect(out.receipt?.status).toBe('awaiting_payment');expect(out.readiness.length).toBeGreaterThan(0);
  expect(()=>publicCollectible(out.receipt!.id)).toThrow();
  expect(()=>tx(sql=>optInCollectible(sql,actor,id,consent))).toThrow('STALE_REVISION');
 });
 it('enforces ownership including original guest cookie after Portal login',()=>{
  vi.stubEnv('ENABLE_NFT_RECEIPTS','true');const id=fixture();
  const user:Actor={kind:'user',userId:'demo_creator',key:'user:demo_creator',roles:[],scopes:[]};
  expect(()=>ownedCheckout(user,id)).toThrow('NOT_FOUND');
  expect(ownedCheckout(user,id,{anonymous:'nft-cookie'}).id).toBe(id);
  expect(()=>ownedCheckout({...user,kind:'agent'},id,{anonymous:'nft-cookie'})).toThrow('NOT_FOUND');
  expect(()=>ownedCheckout({...actor,key:'guest:other'},id)).toThrow('NOT_FOUND');
 });
 it('queues only paid intent and cancels before mint on refund',()=>{
  vi.stubEnv('ENABLE_NFT_RECEIPTS','true');const id=fixture();tx(sql=>optInCollectible(sql,actor,id,consent));
  db().query("UPDATE checkout_attempts SET status='paid' WHERE id=?1",[id]);queuePaidCollectible(db(),id);
  expect(collectibleView(id).receipt?.status).toBe('queued');
  db().query("UPDATE checkout_attempts SET status='refunded',refunded_minor=3500 WHERE id=?1",[id]);queuePaidCollectible(db(),id);
  expect(collectibleView(id).receipt?.status).toBe('cancelled');
 });
 it('rejects malformed/checksummed/zero addresses and mainnet configuration',()=>{
  vi.stubEnv('ENABLE_NFT_RECEIPTS','true');const id=fixture();
  for(const recipient of ['0x'+'0'.repeat(40),'sam.eth','0xAbCd000000000000000000000000000000000000'])expect(()=>tx(sql=>optInCollectible(sql,actor,id,{...consent,recipient}))).toThrow();
  vi.stubEnv('NFT_CHAIN_ID','1');expect(collectibleReadiness()).toContain('NFT_TESTNET_ONLY');
 });
 it('escapes artwork, blocks arbitrary remote fetches and excludes private metadata',async()=>{
  vi.stubEnv('NFT_ASSET_DIR','/tmp/rg-nft-unit-art');vi.stubEnv('NFT_PUBLIC_ORIGIN','https://store.example');
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  const art=await prepareArtwork({public_id:'0x'+'ab'.repeat(32),disclaimer_version:COLLECTIBLE_DISCLAIMER_VERSION},{email:'PRIVATE',shopify_order_id:'PRIVATE',product_snapshot:{productTitle:'<script>evil</script>',variantTitle:'XL',image:'http://127.0.0.1/secret'}});
  expect(fetch).not.toHaveBeenCalled();expect(art.metadata).not.toContain('PRIVATE');expect(art.metadata).not.toContain('shopify_order');expect(art.metadata).toContain('definitely does not guarantee');
  expect(receiptSvg('<script>','&')).not.toContain('<script>');
  expect(JSON.parse(Buffer.from(art.tokenUri.split(',')[1],'base64').toString()).image_data).toContain('&lt;script&gt;');
  expect(readFileSync(art.artworkPath).subarray(1,4).toString()).toBe('PNG');rmSync('/tmp/rg-nft-unit-art',{recursive:true,force:true});
 });
 it('exposes owner API parity, idempotent opt-in and Origin protection',async()=>{
  vi.stubEnv('ENABLE_NFT_RECEIPTS','true');vi.stubEnv('APP_MODE','preview');vi.stubEnv('ENABLE_DIGITAL_POC','true');vi.stubEnv('APP_ORIGIN','http://test');
  const id=fixture(),ctx={params:Promise.resolve({path:['checkouts',id,'collectible']})};
  const req=(method:string,body?:unknown,origin='http://test')=>new NextRequest('http://test/api/v1/checkouts/'+id+'/collectible',{method,headers:{origin,cookie:'rg_commerce_anonymous=nft-cookie','Content-Type':'application/json','Idempotency-Key':'nft-intent-'+id},body:body===undefined?undefined:JSON.stringify(body)});
  expect((await POST(req('POST',consent,'https://other.test'),ctx)).status).toBe(403);
  const first=await POST(req('POST',consent),ctx);expect(first.status).toBe(200);
  const a=await first.json(),second=await POST(req('POST',consent),ctx);expect((await second.json()).receipt.id).toBe(a.receipt.id);
  expect((await GET(req('GET'),ctx)).status).toBe(200);
  expect((await DELETE(req('DELETE'),ctx)).status).toBe(200);
  expect(collectibleView(id).receipt?.status).toBe('cancelled');
 });

 it('upgrades an existing v8 receipt without losing issuance data',()=>{
  const sql=new Database(':memory:');sql.exec("CREATE TABLE checkout_attempts(id TEXT PRIMARY KEY); INSERT INTO checkout_attempts VALUES ('old-checkout');");
  sql.exec(readFileSync('sql/008_collectibles.sql','utf8'));
  sql.prepare("INSERT INTO collectible_receipts(id,checkout_id,public_id,recipient,disclaimer_version,metadata,token_uri,artwork_path,artwork_sha256) VALUES('old','old-checkout','public','recipient','v1','{}','uri','path','hash')").run();
  sql.prepare("INSERT INTO collectible_transactions(id,receipt_id,chain_id,signer,nonce,tx_hash,raw_transaction,status) VALUES('tx','old',11155111,'signer',0,'txhash','raw','signed')").run();
  sql.exec(readFileSync('sql/009_collectible_immutability.sql','utf8'));
  expect(()=>sql.prepare("UPDATE collectible_receipts SET metadata='changed' WHERE id='old'").run()).toThrow('COLLECTIBLE_ISSUANCE_IMMUTABLE');
  expect(()=>sql.prepare("DELETE FROM collectible_transactions WHERE id='tx'").run()).toThrow('COLLECTIBLE_TRANSACTION_HISTORY_IMMUTABLE');
  sql.prepare("UPDATE collectible_receipts SET status='broadcast' WHERE id='old'").run();
  expect((sql.prepare("SELECT token_uri FROM collectible_receipts WHERE id='old'").get() as any).token_uri).toBe('uri');sql.close();
 });

});
export {fixture,actor,consent};
