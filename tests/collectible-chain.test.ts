import {beforeAll,afterAll,afterEach,describe,it,expect,vi} from 'vitest';
import {spawn,type ChildProcess} from 'node:child_process';
import {readFileSync,rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createPublicClient,createWalletClient,http,keccak256,toHex,type Hex} from 'viem';
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts';
import {foundry} from 'viem/chains';
import {db,tx} from '../src/lib/db';
import {optInCollectible,collectibleView,queuePaidCollectible} from '../src/lib/collectibles';
import {collectibleTick} from '../src/lib/collectible-worker';
import {receiptChain,receiptAbi} from '../src/lib/collectibles-chain';
import {hash,type Actor} from '../src/lib/security';
import {COLLECTIBLE_DISCLAIMER_VERSION} from '../src/lib/collectible-config';
const artifact=JSON.parse(readFileSync('contracts/artifacts/CommerceReceipt.json','utf8'));
const rpc='http://127.0.0.1:18547';const client=createPublicClient({chain:foundry,transport:http(rpc,{retryCount:0})});
const adminKey=generatePrivateKey(),minterKey=generatePrivateKey(),admin=privateKeyToAccount(adminKey),minter=privateKeyToAccount(minterKey);
const adminWallet=createWalletClient({chain:foundry,transport:http(rpc),account:admin}),minterWallet=createWalletClient({chain:foundry,transport:http(rpc),account:minter});
let anvil:ChildProcess,contract:`0x${string}`;
async function mine(hash:Hex){return await client.waitForTransactionReceipt({hash})}
function setup(){vi.stubEnv('ENABLE_NFT_RECEIPTS','true');vi.stubEnv('NFT_CHAIN_ID','31337');vi.stubEnv('NFT_ALLOW_LOCAL_CHAIN','true');vi.stubEnv('NFT_CONTRACT_ADDRESS',contract);vi.stubEnv('NFT_RPC_URL',rpc);vi.stubEnv('NFT_MINTER_PRIVATE_KEY',minterKey);vi.stubEnv('NFT_PUBLIC_ORIGIN','http://127.0.0.1:3311');vi.stubEnv('NFT_ASSET_DIR','/tmp/rg-nft-chain-art');vi.stubEnv('NFT_CONFIRMATIONS','1');}
function fixture(){const id='nft-chain-'+randomUUID(),a:Actor={kind:'guest',key:'guest:'+hash(id),roles:[],scopes:[]};db().query("INSERT INTO price_quotes(id,actor_key,product_id,currency,base_minor,discount_bps,final_minor,status,snapshot,expires_at) VALUES(?1,?2,'test','USD',500,0,500,'ready_paid','{}','2036-01-01')",[id,a.key]);db().query("INSERT INTO checkout_attempts(id,quote_id,actor_key,email,product_id,asset_sha256,variant_id,amount_minor,currency,status,checkout_mode,product_snapshot) VALUES(?1,?1,?2,'test@example.com','test','sha','variant',500,'USD','paid','shopify_test',?3)",[id,a.key,{productTitle:'Anvil product',variantTitle:'XL',image:'/field-guide-cover.png'}]);db().query("INSERT INTO commerce_financial_events(id,source_key,checkout_id,kind,amount_minor,currency,source) VALUES(?1,?1,?1,'sale',500,'USD','shopify')",[id]);tx(sql=>optInCollectible(sql,a,id,{recipient:admin.address,confirmed:true,disclaimerVersion:COLLECTIBLE_DISCLAIMER_VERSION}));return id;}
beforeAll(async()=>{
 anvil=spawn('anvil',['--silent','--port','18547','--hardfork','cancun'],{stdio:'ignore'});
 let ready=false;for(let i=0;i<80;i++){try{await client.getChainId();ready=true;break}catch{await new Promise(r=>setTimeout(r,50))}}if(!ready)throw new Error('Anvil unavailable');
 for(const address of [admin.address,minter.address])await client.request({method:'anvil_setBalance' as any,params:[address,'0x56BC75E2D63100000'] as any});
 const deployment=await mine(await adminWallet.deployContract({abi:artifact.abi,bytecode:artifact.bytecode,args:[admin.address,minter.address]}));contract=deployment.contractAddress!;
},30000);
afterEach(()=>vi.unstubAllEnvs());afterAll(()=>{anvil?.kill('SIGTERM');rmSync('/tmp/rg-nft-chain-art',{recursive:true,force:true})});
describe('real local Ethereum collectible contract and worker',()=>{
 it('enforces minter role, unique receipts, zero validation and immutable original issuance after transfer',async()=>{
  const receiptId=keccak256(toHex(randomUUID())),uri='data:application/json;base64,e30=';
  await expect(adminWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:[receiptId,admin.address,uri]})).rejects.toThrow();
  await mine(await minterWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:[receiptId,admin.address,uri]}));
  await expect(minterWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:[receiptId,minter.address,uri]})).rejects.toThrow();
  await expect(minterWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:['0x'+'0'.repeat(64) as Hex,admin.address,uri]})).rejects.toThrow();
  const transfer=artifact.abi.find((v:any)=>v.name==='transferFrom');expect(transfer).toBeDefined();
  await mine(await adminWallet.writeContract({address:contract,abi:artifact.abi,functionName:'transferFrom',args:[admin.address,minter.address,BigInt(receiptId)]}));
  const original=await client.readContract({address:contract,abi:receiptAbi,functionName:'issuance',args:[receiptId]});expect(original[0]).toBe(admin.address);expect(original[1]).toBe(keccak256(toHex(uri)));
  expect(artifact.abi.some((v:any)=>['burn','setTokenURI'].includes(v.name))).toBe(false);
 });
 it('persists signed bytes before broadcast, recovers a timeout with the same hash, and confirms exactly once',async()=>{
  setup();const snapshot=await client.request({method:'evm_snapshot' as any});const checkoutId=fixture();const chain=receiptChain();let attempted=0;
  const delayed={...chain,broadcast:async(raw:Hex)=>{attempted++;expect(db().query('SELECT raw_transaction FROM collectible_transactions WHERE raw_transaction=?1',[raw]).rowCount).toBe(1);if(attempted===1)throw new Error('simulated timeout');await chain.broadcast(raw)}};
  await collectibleTick({chain:delayed,recheck:async()=>{}});const first=collectibleView(checkoutId).receipt!;expect(first.status).toBe('broadcast');
  db().query('UPDATE collectible_receipts SET next_attempt_at=NULL WHERE checkout_id=?1',[checkoutId]);
  await collectibleTick({chain:delayed,recheck:async()=>{}});
  const second=collectibleView(checkoutId).receipt!;expect(second.transactionHash).toBe(first.transactionHash);
  db().query('UPDATE collectible_receipts SET next_attempt_at=NULL WHERE checkout_id=?1',[checkoutId]);
  await collectibleTick({chain:delayed,recheck:async()=>{}});expect(collectibleView(checkoutId).receipt?.status).toBe('confirmed');
  const row=db().query('SELECT * FROM collectible_receipts WHERE checkout_id=?1',[checkoutId]).rows[0];
  const tokenURI=await client.readContract({address:contract,abi:artifact.abi,functionName:'tokenURI',args:[BigInt(row.public_id)]});expect(tokenURI).toBe(row.token_uri);
  expect(()=>db().query("UPDATE collectible_receipts SET metadata='{}' WHERE id=?1",[row.id])).toThrow('COLLECTIBLE_ISSUANCE_IMMUTABLE');
  expect(()=>db().query("UPDATE collectible_receipts SET artwork_path='/tmp/changed.png' WHERE id=?1",[row.id])).toThrow('COLLECTIBLE_ISSUANCE_IMMUTABLE');
  expect(()=>db().query("UPDATE collectible_transactions SET raw_transaction='0x00' WHERE receipt_id=?1",[row.id])).toThrow('COLLECTIBLE_SIGNED_BYTES_IMMUTABLE');
  expect(db().query('SELECT * FROM collectible_transactions WHERE receipt_id=?1',[row.id]).rows).toHaveLength(1);
  db().query("UPDATE checkout_attempts SET status='refunded',refunded_minor=500 WHERE id=?1",[checkoutId]);queuePaidCollectible(db(),checkoutId);expect(collectibleView(checkoutId).receipt?.status).toBe('confirmed');
  expect(()=>tx(sql=>optInCollectible(sql,{kind:'guest',key:row.actor_key,roles:[],scopes:[]},checkoutId,{}))).toThrow();
  // Reorg removes the mint: recover by rebroadcasting exactly the original transaction.
  await client.request({method:'evm_revert' as any,params:[snapshot] as any});
  db().query('UPDATE collectible_receipts SET next_attempt_at=NULL WHERE checkout_id=?1',[checkoutId]);
  await collectibleTick({chain:delayed,recheck:async()=>{}});
  expect(collectibleView(checkoutId).receipt?.transactionHash).toBe(first.transactionHash);
  db().query('UPDATE collectible_receipts SET next_attempt_at=NULL WHERE checkout_id=?1',[checkoutId]);
  await collectibleTick({chain:delayed,recheck:async()=>{}});
  expect(collectibleView(checkoutId).receipt?.status).toBe('confirmed');
  const t=db().query('SELECT fee_wei FROM collectible_transactions WHERE receipt_id=?1',[row.id]).rows[0];expect(BigInt(t.fee_wei)).toBeGreaterThan(0n);
 });
 it('rejects unsafe recipients, blocks receiver reentry, and respects minter revocation',async()=>{
  const rejecting=JSON.parse(readFileSync('contracts/artifacts/RejectingReceiver.json','utf8'));
  const reentrant=JSON.parse(readFileSync('contracts/artifacts/ReentrantReceiver.json','utf8'));
  const bad=(await mine(await adminWallet.deployContract({abi:rejecting.abi,bytecode:rejecting.bytecode}))).contractAddress!;
  const good=(await mine(await adminWallet.deployContract({abi:reentrant.abi,bytecode:reentrant.bytecode}))).contractAddress!;
  const receiptId=keccak256(toHex(randomUUID()));
  await expect(minterWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:[receiptId,bad,'uri']})).rejects.toThrow();
  const role=await client.readContract({address:contract,abi:receiptAbi,functionName:'MINTER_ROLE'});
  await mine(await adminWallet.writeContract({address:contract,abi:artifact.abi,functionName:'grantRole',args:[role,good]}));
  await mine(await minterWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:[receiptId,good,'uri']}));
  expect(await client.readContract({address:good,abi:reentrant.abi,functionName:'duplicateBlocked'})).toBe(true);
  await mine(await adminWallet.writeContract({address:contract,abi:artifact.abi,functionName:'revokeRole',args:[role,minter.address]}));
  await expect(minterWallet.writeContract({address:contract,abi:receiptAbi,functionName:'mintReceipt',args:[keccak256(toHex(randomUUID())),admin.address,'uri']})).rejects.toThrow();
 });

});
