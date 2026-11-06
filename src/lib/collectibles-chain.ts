import {createPublicClient,createWalletClient,http,parseAbi,keccak256,toHex,decodeEventLog,type Hex,type Address} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {sepolia,foundry} from 'viem/chains';
import {collectibleConfig} from './collectible-config';
export const receiptAbi=parseAbi([
 'function MINTER_ROLE() view returns (bytes32)', 'function hasRole(bytes32 role,address account) view returns (bool)',
 'function supportsInterface(bytes4 interfaceId) view returns (bool)',
 'function issuance(bytes32) view returns (address recipient,bytes32 uriHash)',
 'function mintReceipt(bytes32 receiptId,address recipient,string uri)',
 'event ReceiptMinted(bytes32 indexed receiptId,uint256 indexed tokenId,address indexed recipient,bytes32 uriHash)'
]);
export class NftError extends Error{constructor(public code:string){super(code)}}
export type SignedMint={hash:Hex;raw:Hex;nonce:number;signer:Address};
export interface ReceiptChain{
 signer:Address;
 verify(forSigning?:boolean):Promise<void>;
 issuance(id:Hex):Promise<readonly [Address,Hex]>;
 sign(row:any,nonceFloor:number):Promise<SignedMint>;
 broadcast(raw:Hex):Promise<void>;
 receipt(hash:Hex):Promise<any|null>;
 block(number:bigint):Promise<any>;
 head():Promise<bigint>;
 nonce(signer:Address,blockTag?:'pending'|'latest'):Promise<number>;
}
export function receiptChain():ReceiptChain{
 const c=collectibleConfig();const account=privateKeyToAccount(process.env.NFT_MINTER_PRIVATE_KEY as Hex);
 const chain=c.chainId===31337?foundry:sepolia,transport=http(c.rpc,{timeout:12000,retryCount:0});
 const client=createPublicClient({chain,transport}),wallet=createWalletClient({chain,transport,account});
 const address=c.contract as Address;
 return {signer:account.address,
  async verify(forSigning=true){
   if(await client.getChainId()!==c.chainId)throw new NftError('NFT_CHAIN_MISMATCH');
   if(!await client.getBytecode({address}))throw new NftError('NFT_CONTRACT_MISSING');
   if(!await client.readContract({address,abi:receiptAbi,functionName:'supportsInterface',args:['0x80ac58cd']}))throw new NftError('NFT_CONTRACT_INVALID');
   if(!forSigning)return;
   const role=await client.readContract({address,abi:receiptAbi,functionName:'MINTER_ROLE'});
   if(!await client.readContract({address,abi:receiptAbi,functionName:'hasRole',args:[role,account.address]}))throw new NftError('NFT_MINTER_ROLE_REQUIRED');
   if(await client.readContract({address,abi:receiptAbi,functionName:'hasRole',args:['0x'+'0'.repeat(64) as Hex,account.address]}))throw new NftError('NFT_ADMIN_KEY_MUST_STAY_OUTSIDE_APP');
  },
  async issuance(id){return await client.readContract({address,abi:receiptAbi,functionName:'issuance',args:[id]})},
  async nonce(signer,blockTag='pending'){return await client.getTransactionCount({address:signer,blockTag})},
  async sign(row,nonceFloor){
   const nonce=await client.getTransactionCount({address:account.address,blockTag:'pending'});
   if(nonce<nonceFloor)throw new NftError('NFT_NONCE_NOT_RECONCILED');
   const {encodeFunctionData}=await import('viem');
   const data=encodeFunctionData({abi:receiptAbi,functionName:'mintReceipt',args:[row.public_id as Hex,row.recipient as Address,row.token_uri]});
   const estimate=await client.estimateGas({account,address:undefined,to:address,data} as any);
   const gas=estimate+estimate/5n;
   if(gas>BigInt(c.maxGas))throw new NftError('NFT_GAS_LIMIT');
   const fees=await client.estimateFeesPerGas();
   if(!fees.maxFeePerGas||fees.maxFeePerGas>BigInt(c.maxFeeGwei)*1_000_000_000n)throw new NftError('NFT_GAS_PRICE_LIMIT');
   if(await client.getBalance({address:account.address})<gas*fees.maxFeePerGas)throw new NftError('NFT_INSUFFICIENT_GAS_BALANCE');
   const raw=await wallet.signTransaction({to:address,data,value:0n,nonce,gas,maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas,type:'eip1559'});
   return {raw,hash:keccak256(raw),nonce,signer:account.address};
  },
  async broadcast(raw){await client.sendRawTransaction({serializedTransaction:raw})},
  async receipt(hash){try{return await client.getTransactionReceipt({hash})}catch(e:any){if(e?.name==='TransactionReceiptNotFoundError')return null;throw e}},
  async block(blockNumber){return await client.getBlock({blockNumber})},async head(){return await client.getBlockNumber()}
 };
}
export function matchingIssuance(row:any,value:readonly [Address,Hex]){return value[0].toLowerCase()===row.recipient.toLowerCase()&&value[1]===keccak256(toHex(row.token_uri));}
export function verifiedMintLog(row:any,receipt:any){return receipt.logs.some((log:any)=>{try{if(log.address.toLowerCase()!==row.contract_address.toLowerCase())return false;const result=decodeEventLog({abi:receiptAbi,data:log.data,topics:log.topics});return result.eventName==='ReceiptMinted'&&result.args.receiptId===row.public_id&&result.args.tokenId===BigInt(row.public_id)&&result.args.recipient.toLowerCase()===row.recipient.toLowerCase()&&result.args.uriHash===keccak256(toHex(row.token_uri));}catch{return false}});}
