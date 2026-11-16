'use client';
import {useCallback,useEffect,useState} from 'react';
import {Button} from '@raidguild/brand-system/components';
import type {StoreProduct} from './storefront';

type Slot={productId:string;galleryImageUrl:string|null};
type Settings={revision:number;slots:Slot[]};
const blank=():Slot=>({productId:'',galleryImageUrl:null});
const padded=(slots:Slot[])=>[...slots,...Array.from({length:Math.max(0,3-slots.length)},blank)].slice(0,3);
const gallery=(product?:StoreProduct)=>product?[product.body.image,...(product.body.images||[]).map(image=>image.url)].filter((url,index,all)=>!!url&&all.indexOf(url)===index):[];

export default function StorefrontEditor({manager}:{manager:boolean}){
  const [settings,setSettings]=useState<Settings|null>(null),[slots,setSlots]=useState<Slot[]>(padded([])),[products,setProducts]=useState<StoreProduct[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const load=useCallback(async()=>{
    try{
      const [stateResponse,catalogResponse]=await Promise.all([fetch('/api/v1/manage/storefront'),fetch('/api/v1/catalog/products')]);
      const [state,catalog]=await Promise.all([stateResponse.json(),catalogResponse.json()]);
      if(!stateResponse.ok)throw new Error(state.error?.code||'Cannot load storefront settings');
      if(!catalogResponse.ok)throw new Error(catalog.error?.code||'Cannot load product catalog');
      setSettings(state);setSlots(padded(state.slots));setProducts(catalog.items);setMessage('');
    }catch(error){setMessage((error as Error).message)}
  },[]);
  useEffect(()=>{if(manager)load()},[manager,load]);
  function change(index:number,patch:Partial<Slot>){setSlots(current=>current.map((slot,position)=>position===index?{...slot,...patch}:slot))}
  function swap(index:number,direction:-1|1){const other=index+direction;if(other<0||other>2)return;setSlots(current=>{const next=[...current];[next[index],next[other]]=[next[other],next[index]];return next})}
  async function save(){if(!settings)return;setBusy(true);try{
    const selected=slots.filter(slot=>slot.productId);
    const response=await fetch('/api/v1/manage/storefront',{method:'PATCH',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({expectedRevision:settings.revision,slots:selected})});
    const state=await response.json();if(!response.ok)throw new Error(state.error?.code||'Could not save');
    setSettings(state);setSlots(padded(state.slots));setMessage('Featured products saved.');
  }catch(error){setMessage((error as Error).message)}finally{setBusy(false)}}
  if(!manager)return <main className="shell section"><h1>Storefront settings</h1><p className="notice">A Commerce manager account is required.</p></main>;
  return <main className="shell section storefront-editor"><span className="eyebrow">Commerce management</span><h1>Featured products.</h1><p className="lede">Choose up to three visible products. Position one is the large feature; positions two and three are the smaller cards. Removing every product keeps the feature section empty.</p>
    {settings?<><div className="storefront-editor-slots">{slots.map((slot,index)=>{const product=products.find(item=>item.id===slot.productId);const images=gallery(product);return <div className="panel stack" key={index}><div className="row"><strong>Position {index+1}</strong><div><button type="button" disabled={index===0} onClick={()=>swap(index,-1)} aria-label={`Move position ${index+1} up`}>↑</button><button type="button" disabled={index===2} onClick={()=>swap(index,1)} aria-label={`Move position ${index+1} down`}>↓</button></div></div><label className="field">Product<select value={slot.productId} onChange={event=>change(index,{productId:event.target.value,galleryImageUrl:null})}><option value="">No product</option>{slot.productId&&!product&&<option value={slot.productId}>Unavailable product: {slot.productId}</option>}{products.map(item=><option value={item.id} key={item.id}>{item.body.title}</option>)}</select></label><label className="field">Feature photo<select value={slot.galleryImageUrl||''} disabled={!product} onChange={event=>change(index,{galleryImageUrl:event.target.value||null})}><option value="">Default product photo</option>{images.map((url,imageIndex)=><option value={url} key={url}>Gallery photo {imageIndex+1}</option>)}</select></label>{product&&images.length>0&&<img className="storefront-editor-preview" src={slot.galleryImageUrl||images[0]} alt={`Preview of ${product.body.title}`}/>}</div>})}</div><div className="row storefront-editor-actions"><Button disabled={busy} onClick={save}>{busy?'Saving…':'Save featured products'}</Button><button type="button" onClick={load} disabled={busy}>Reload</button><span className="muted">Revision {settings.revision}</span></div></>:!message&&<p>Loading storefront settings…</p>}
    {message&&<p className="notice" role="status">{message}</p>}
  </main>;
}
