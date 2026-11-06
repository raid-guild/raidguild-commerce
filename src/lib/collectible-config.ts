export const DEFAULT_SEPOLIA_RPC='https://ethereum-sepolia-rpc.publicnode.com';
export const COLLECTIBLE_DISCLAIMER_VERSION='2026-11-06';
export const COLLECTIBLE_DISCLAIMER='Receive a collectible featuring your purchased product’s artwork. It does not grant product access, ownership rights, or refund rights. Holding this NFT definitely does not guarantee eligibility for, or factor into, any future airdrop.';
export function collectibleEnabled(){return process.env.ENABLE_NFT_RECEIPTS==='true';}
export function collectibleConfig(){
 const chainId=Number(process.env.NFT_CHAIN_ID||11155111);
 const positive=(name:string,fallback:number)=>{const n=Number(process.env[name]||fallback);return Number.isSafeInteger(n)&&n>0?n:fallback;};
 return {chainId,contract:process.env.NFT_CONTRACT_ADDRESS||'',rpc:process.env.NFT_RPC_URL?.trim()||(chainId===11155111?DEFAULT_SEPOLIA_RPC:''),origin:(process.env.NFT_PUBLIC_ORIGIN||process.env.APP_ORIGIN||'').replace(/\/+$/,''),assetDir:process.env.NFT_ASSET_DIR||'/data/collectibles',confirmations:positive('NFT_CONFIRMATIONS',3),maxGas:positive('NFT_MAX_GAS',4000000),maxFeeGwei:positive('NFT_MAX_FEE_PER_GAS_GWEI',10)};
}
export function collectibleReadiness(){
 const c=collectibleConfig(),reasons:string[]=[];
 if(!collectibleEnabled())reasons.push('NFT_RECEIPTS_DISABLED');
 if(c.chainId!==11155111&&!(process.env.NODE_ENV!=='production'&&c.chainId===31337&&process.env.NFT_ALLOW_LOCAL_CHAIN==='true'))reasons.push('NFT_TESTNET_ONLY');
 if(!/^0x[0-9a-fA-F]{40}$/.test(c.contract))reasons.push('NFT_CONTRACT_NOT_CONFIGURED');
 if(!c.rpc)reasons.push('NFT_RPC_NOT_CONFIGURED');
 if(!/^0x[0-9a-fA-F]{64}$/.test(process.env.NFT_MINTER_PRIVATE_KEY||''))reasons.push('NFT_MINTER_NOT_CONFIGURED');
 try{const u=new URL(c.origin);if(u.protocol!=='https:'&&!(process.env.NODE_ENV!=='production'&&u.hostname==='127.0.0.1'))throw new Error();}catch{reasons.push('NFT_PUBLIC_ORIGIN_INVALID');}
 return reasons;
}
