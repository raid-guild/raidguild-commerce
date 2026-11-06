'use client';
import {useEffect,useState} from 'react';
import {COLLECTIBLE_DISCLAIMER,COLLECTIBLE_DISCLAIMER_VERSION} from '@/lib/collectible-config';
export type NftChoice={enabled:boolean;recipient:string;confirmed:boolean};
async function request(path:string,method='GET',body?:unknown){const r=await fetch('/api/v1/'+path,{method,headers:{'Content-Type':'application/json',...(['POST','DELETE'].includes(method)?{'Idempotency-Key':crypto.randomUUID()}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(data.error?.code||'Request failed');return data;}
export async function saveCollectibleChoice(checkoutId:string,choice:NftChoice){
 if(!choice.enabled)return;
 const path=`checkouts/${encodeURIComponent(checkoutId)}/collectible`,old=await request(path);
 // A response lost after a successful opt-in must not create a second intent.
 if(old.receipt&&old.receipt.status!=='cancelled'&&old.receipt.recipient.toLowerCase()===choice.recipient.trim().toLowerCase())return old;
 return await request(path,'POST',{recipient:choice.recipient.trim(),confirmed:choice.confirmed,disclaimerVersion:COLLECTIBLE_DISCLAIMER_VERSION,expectedRevision:old.receipt?.revision});
}
export function CollectibleOption({value,onChange,image}:{value:NftChoice;onChange:(v:NftChoice)=>void;image?:string}){return <details className="nft-option"><summary>Optional NFT collectible · free</summary><label><input type="checkbox" checked={value.enabled} onChange={e=>onChange({...value,enabled:e.target.checked})}/> Send me a collectible on Sepolia testnet</label>{value.enabled&&<div className="stack">{image&&<img src={image} alt="Product artwork for the optional collectible" style={{width:110,height:110,objectFit:'contain'}}/>}<label className="field">Ethereum address<input autoComplete="off" placeholder="0x…" value={value.recipient} onChange={e=>onChange({...value,recipient:e.target.value,confirmed:false})}/></label><p className="muted">No wallet connection or signature. We cover gas. The receiving address and product collectible will be public. Sepolia testing only; minting may wait for setup.</p><p className="muted">{COLLECTIBLE_DISCLAIMER}</p><label><input type="checkbox" checked={value.confirmed} onChange={e=>onChange({...value,confirmed:e.target.checked})}/> I confirm the address and want this public collectible.</label></div>}</details>}
function Status({data}:{data:any}){
 const receipt=data?.receipt;if(!receipt)return null;
 const pendingSetup=data.readiness?.length>0&&!['confirmed','broadcast','signed','needs_review','cancelled'].includes(receipt.status);
 return <div className="notice"><strong>{receipt.status==='confirmed'?'NFT collectible confirmed':pendingSetup?'NFT requested · minting setup pending':`NFT collectible · ${receipt.status.replaceAll('_',' ')}`}</strong><p>{receipt.recipient}</p>{receipt.transactionHash&&<a href={`https://sepolia.etherscan.io/tx/${receipt.transactionHash}`} target="_blank" rel="noreferrer">View transaction ↗</a>}{receipt.publicUrl&&<p><a href={receipt.publicUrl}>View collectible →</a></p>}{receipt.errorCode&&<p>Minting needs attention: {receipt.errorCode.replaceAll('_',' ').toLowerCase()}. Your purchase is unaffected.</p>}</div>;
}
export function PurchaseCollectible({checkoutId}:{checkoutId:string}){
 const [data,setData]=useState<any>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[choice,setChoice]=useState<NftChoice>({enabled:false,recipient:'',confirmed:false});
 async function refresh(){try{setData(await request(`checkouts/${encodeURIComponent(checkoutId)}/collectible`))}catch{}}
 useEffect(()=>{refresh()},[checkoutId]);
 async function save(){setBusy(true);setMessage('');try{setData(await saveCollectibleChoice(checkoutId,choice));setChoice({...choice,enabled:false})}catch(e){setMessage((e as Error).message.replaceAll('_',' ').toLowerCase())}finally{setBusy(false)}}
 async function cancel(){setBusy(true);try{setData(await request(`checkouts/${encodeURIComponent(checkoutId)}/collectible`,'DELETE'))}catch(e){setMessage((e as Error).message)}finally{setBusy(false)}}
 if(!data)return null;
 const editable=!data.receipt||['awaiting_payment','queued','cancelled'].includes(data.receipt.status);
 return <section className="stack"><Status data={data}/>{editable&&<><CollectibleOption value={choice} onChange={setChoice}/>{choice.enabled&&<button disabled={busy||!choice.confirmed||!choice.recipient} onClick={save}>Save collectible request</button>}{data.receipt&&data.receipt.status!=='cancelled'&&<button disabled={busy} onClick={cancel}>Cancel unminted collectible</button>}</>}<button disabled={busy} onClick={refresh}>Refresh collectible status</button>{message&&<p role="alert">{message}</p>}</section>;
}
export function CollectiblesPage({publicId}:{publicId?:string}){
 const [data,setData]=useState<any>(null),[message,setMessage]=useState('');
 useEffect(()=>{(publicId?Promise.resolve():request('me')).then(()=>request(publicId?`collectibles/${encodeURIComponent(publicId)}/metadata`:'me/collectibles')).then(setData).catch(()=>setMessage(publicId?'Collectible not available.':'Open Commerce from Portal or return in the browser used for your purchase.'))},[publicId]);
 return <main className="shell section"><div className="eyebrow">RaidGuild collectibles</div><h1>{publicId?'A piece of the Guild.':'Your collectibles.'}</h1><p className="lede">Optional product-artwork receipts. Your purchases and access are managed separately.</p>{message&&<p role="alert">{message}</p>}{!data&&!message&&<p>Loading…</p>}{publicId&&data?<div className="two-col"><img style={{width:'100%',maxWidth:500}} src={data.image} alt={data.name}/><div className="stack"><h2>{data.name}</h2><p>{data.description}</p><p>Sepolia test collectible</p><p>Refunds do not burn this collectible. Payment status is private.</p><a href={`/api/v1/collectibles/${publicId}/metadata`}>View metadata ↗</a></div></div>:data?.items?.map((item:any)=><article className="panel stack" key={item.checkoutId}><h2>{item.title}</h2><PurchaseCollectible checkoutId={item.checkoutId}/></article>)}{data?.items?.length===0&&<p>No eligible purchases in this session yet.</p>}</main>;
}
