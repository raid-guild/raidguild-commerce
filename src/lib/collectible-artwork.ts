import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import sharp from 'sharp';
import { collectibleConfig, COLLECTIBLE_DISCLAIMER } from './collectible-config';
const escaped=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
export function receiptSvg(title:string,variant:string,photo?:string){return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1100" viewBox="0 0 900 1100"><rect width="900" height="1100" fill="#0b2e2e"/><rect x="24" y="24" width="852" height="1052" rx="22" fill="#f0ead8" stroke="#ee3c78" stroke-width="8"/><text x="70" y="110" font-family="sans-serif" font-size="40" font-weight="bold" fill="#0b2e2e">RaidGuild · Collectible receipt</text><rect x="70" y="160" width="760" height="690" rx="18" fill="#0b2e2e"/><text x="450" y="450" text-anchor="middle" font-family="sans-serif" font-size="60" fill="#ee3c78">RAIDGUILD</text><text x="450" y="510" text-anchor="middle" font-family="sans-serif" font-size="24" fill="#f0ead8">Product artwork collectible</text>${photo?`<image href="${escaped(photo)}" x="80" y="170" width="740" height="670" preserveAspectRatio="xMidYMid meet"/>`:''}<text x="70" y="920" font-family="sans-serif" font-size="28" fill="#0b2e2e">${escaped(title.slice(0,44))}</text><text x="70" y="965" font-family="sans-serif" font-size="22" fill="#0b2e2e">${escaped(variant.slice(0,55))}</text><text x="70" y="1020" font-family="sans-serif" font-size="20" fill="#ee3c78">SEPOLIA TEST COLLECTIBLE · No access or airdrop rights</text></svg>`;}
async function sourceBytes(url:string):Promise<Buffer>{
 if(url.startsWith('/')&&!url.startsWith('//')){
  const root=resolve('public'),file=resolve(root,'.'+url);
  if(!file.startsWith(root+sep)||!/^\/[a-zA-Z0-9/_.-]+\.(png|jpe?g|webp)$/i.test(url))throw new Error('UNTRUSTED_IMAGE');
  const b=await readFile(file);if(b.length>5_000_000)throw new Error('IMAGE_TOO_LARGE');return b;
 }
 const u=new URL(url);
 if(u.protocol!=='https:'||u.hostname!=='cdn.shopify.com'||u.username||u.password||u.port)throw new Error('UNTRUSTED_IMAGE');
 const response=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok||!/^image\/(png|jpeg|webp)(;|$)/i.test(response.headers.get('content-type')||''))throw new Error('INVALID_IMAGE');
 const chunks:Uint8Array[]=[];let size=0;const reader=response.body!.getReader();
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>5_000_000)throw new Error('IMAGE_TOO_LARGE');chunks.push(value);}}finally{await reader.cancel();}
 return Buffer.concat(chunks);
}
export async function prepareArtwork(receipt:any,checkout:any){
 const c=collectibleConfig(),snapshot=checkout.product_snapshot||{};
 let photo:string|undefined;
 for(const source of [...new Set([snapshot.image,snapshot.imageFallback].filter(Boolean))]){try{const bytes=await sourceBytes(source);const image=sharp(bytes,{limitInputPixels:20_000_000});const meta=await image.metadata();if(!['png','jpeg','webp'].includes(meta.format||''))throw new Error('INVALID_IMAGE');photo='data:image/png;base64,'+(await image.resize(740,670,{fit:'inside',withoutEnlargement:true}).png().toBuffer()).toString('base64');break;}catch{/* Try trusted main product image, then branded fallback. */}}
 const title=String(snapshot.productTitle||'RaidGuild purchase'),variant=String(snapshot.variantTitle||'');
 const png=await sharp(Buffer.from(receiptSvg(title,variant,photo))).png().toBuffer();
 await mkdir(c.assetDir,{recursive:true});
 const digest=createHash('sha256').update(png).digest('hex'),file=join(c.assetDir,digest+'.png'),tmp=file+'.'+randomUUID()+'.tmp';
 await writeFile(tmp,png,{flag:'wx'});await rename(tmp,file);
 const fallback=receiptSvg(title,variant); // This small SVG is embedded in immutable on-chain metadata.
 const metadata={name:`RaidGuild · ${title.slice(0,100)}`,description:COLLECTIBLE_DISCLAIMER,image:`${c.origin}/api/v1/collectibles/${receipt.public_id}/artwork`,image_data:fallback,external_url:`${c.origin}/collectibles/${receipt.public_id}`,attributes:[{trait_type:'Network',value:'Sepolia testnet'},{trait_type:'Product',value:title},{trait_type:'Variant',value:variant}],properties:{receipt_id:receipt.public_id,disclaimer_version:receipt.disclaimer_version,artwork_sha256:digest,artwork_storage:'Product artwork hosted by Commerce; SVG fallback embedded on chain'}};
 const json=JSON.stringify(metadata),uri='data:application/json;base64,'+Buffer.from(json).toString('base64');
 if(Buffer.byteLength(uri)>24000)throw new Error('METADATA_TOO_LARGE');
 return {metadata:json,tokenUri:uri,artworkPath:file,artworkSha256:digest};
}
