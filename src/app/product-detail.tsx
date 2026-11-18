'use client';
import { useEffect, useRef, useState } from 'react';

export type ProductImage = { url: string; alt: string; width?: number; height?: number };
export type ProductBody = {
  title: string; description: string; descriptionHtml?: string; image: string; images?: ProductImage[];
  details?: { materials?: string; care?: string; sizing?: string; creator?: string; fulfillmentProvider?: string };
  companion?: { title: string; description?: string; url: string };
  variants?: { id: string; title: string; available: boolean; priceMinor: number; currency: string; image?: ProductImage }[];
};

export function ProductGallery({body,variantId}:{body:ProductBody;variantId?:string}) {
  const images = body.images?.length ? body.images : body.image ? [{url:body.image,alt:body.title}] : [];
  const variantImage = body.variants?.find(v=>v.id===variantId)?.image;
  const [chosen,setChosen] = useState<string>('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{setChosen(variantImage?.url || images[0]?.url || '')},[variantImage?.url,body.image,body.images]);
  const active = [variantImage,...images].filter((image):image is ProductImage=>!!image).find(image=>image.url===chosen) || images[0] || variantImage;
  if (!active) return <div className="product-art product-art-empty" aria-label="Product image unavailable">Image coming soon</div>;
  const setNext = (direction:number) => {
    const index=images.findIndex(image=>image.url===active.url);
    setChosen(images[(index+direction+images.length)%images.length]?.url || active.url);
  };
  return <div className="product-gallery">
    <button type="button" className="product-gallery-main" onClick={()=>dialog.current?.showModal()} aria-label={`Enlarge ${active.alt || body.title}`}>
      <img src={active.url} alt={active.alt || body.title} width={active.width} height={active.height}/>
      <span className="product-gallery-zoom">View larger ↗</span>
    </button>
    {images.length>1&&<div className="product-gallery-thumbs" aria-label="Product views">
      {images.map((image,index)=><button key={`${image.url}-${index}`} type="button" className={image.url===active.url?'selected':''} aria-label={`View image ${index+1}: ${image.alt || body.title}`} aria-pressed={image.url===active.url} onClick={()=>setChosen(image.url)}><img src={image.url} alt="" loading="lazy"/></button>)}
    </div>}
    <dialog ref={dialog} className="product-gallery-dialog" onKeyDown={event=>{if(event.key==='ArrowRight'){event.preventDefault();setNext(1)}else if(event.key==='ArrowLeft'){event.preventDefault();setNext(-1)}}} aria-label={`${body.title} image preview`}>
      <div className="product-gallery-dialog-controls"><button type="button" onClick={()=>dialog.current?.close()} aria-label="Close image preview">Close ✕</button></div>
      <img src={active.url} alt={active.alt || body.title}/>
      {images.length>1&&<div className="product-gallery-dialog-controls"><button type="button" onClick={()=>setNext(-1)} aria-label="Previous image">← Previous</button><span>{Math.max(1,images.findIndex(image=>image.url===active.url)+1)} / {images.length}</span><button type="button" onClick={()=>setNext(1)} aria-label="Next image">Next →</button></div>}
    </dialog>
  </div>;
}

export function ProductDescription({body}:{body:ProductBody}) {
  const fields = [['Materials',body.details?.materials],['Care',body.details?.care],['Sizing',body.details?.sizing],['Creator',body.details?.creator],['Fulfilled by',body.details?.fulfillmentProvider]] as const;
  return <section className="product-detail-copy" aria-label="Product details">
    <h2>About this product</h2>
    {body.descriptionHtml?<div className="product-description-rich" dangerouslySetInnerHTML={{__html:body.descriptionHtml}}/>:<p>{body.description}</p>}
    {fields.some(([,value])=>!!value)&&<dl className="product-facts">{fields.filter(([,value])=>!!value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
  </section>;
}

export function ProductCompanion({body}:{body:ProductBody}) {
  if (!body.companion) return null;
  return <section className="product-companion panel" aria-label="Companion app">
    <span className="eyebrow">Companion app</span>
    <h2>{body.companion.title}</h2>
    {body.companion.description&&<p>{body.companion.description}</p>}
    <a href={body.companion.url} target="_blank" rel="noopener noreferrer">Open companion app ↗</a>
  </section>;
}
