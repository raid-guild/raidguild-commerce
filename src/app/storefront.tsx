'use client';
import {Suspense,useEffect,useState} from 'react';
import {useRouter,useSearchParams} from 'next/navigation';
import {CATALOG_CATEGORIES,categoryForProduct,type CatalogCategory} from '@/lib/catalog-category';
import {selectFeatured} from '@/lib/storefront-featured';
import type {ProductBody,ProductImage} from './product-detail';

export type StoreProduct={id:string;slug:string;revision:number;source?:'shopify'|'local-digital';category?:CatalogCategory|null;body:{title:string;description:string;descriptionHtml?:string;details?:ProductBody['details'];images?:ProductImage[];type:'physical'|'digital';priceMinor:number;currency?:string;image:string;pricing?:{kind:'suggested';suggestedMinor:number;minimumMinor:number;freeRequiresPortal:boolean}}};
type CatalogResponse={items:StoreProduct[];degraded?:{shopifyUnavailable?:boolean}|null};
const price=(product:StoreProduct)=>product.body.pricing?.kind==='suggested'?`Suggested ${money(product.body.pricing.suggestedMinor,product.body.currency)}`:money(product.body.priceMinor,product.body.currency);
const money=(minor:number,currency='USD')=>new Intl.NumberFormat('en-US',{style:'currency',currency}).format(minor/100);
const url=(product:StoreProduct)=>`/products/${encodeURIComponent(product.slug)}`;
const image=(product:StoreProduct)=>product.body.images?.[0]?.url||product.body.image||'';
const imageAlt=(product:StoreProduct)=>product.body.images?.[0]?.alt||product.body.title;
const categoryLabel=(product:StoreProduct)=>CATALOG_CATEGORIES.find(item=>item.id===categoryForProduct(product))?.label||'Guild offering';

function ProductPhoto({product,featured=false}:{product:StoreProduct;featured?:boolean}){
  const alternate=featured&&product.id==='gid://shopify/Product/15469772210308'?product.body.images?.find(photo=>photo.url.includes('black-back')):undefined;
  const src=alternate?.url||image(product);
  return <div className={`store-photo${src?'':' store-photo-empty'}`}>
    {src?<img src={src} alt={alternate?.alt||imageAlt(product)} loading="lazy"/>:<span aria-hidden="true">RAIDGUILD / {categoryLabel(product)}</span>}
  </div>;
}

export function StoreProductCard({product,preview}:{product:StoreProduct;preview:boolean}){
  return <a className="store-product-card" href={url(product)}><ProductPhoto product={product}/><div className="store-product-meta"><div className="store-product-kicker">{categoryLabel(product)} <span aria-hidden="true">/</span> {product.body.type==='digital'?'Digital':'Physical'}</div><h3>{product.body.title}</h3><div className="store-product-bottom"><span>{price(product)}</span><span aria-hidden="true">↗</span></div></div>{!preview&&<span className="store-demo-tag">Demo</span>}</a>;
}

function FeatureTile({product,number,kind}:{product:StoreProduct|null;number:string;kind:'lead'|'small'}){
  if(!product)return <div className={`store-feature store-feature-${kind} store-feature-pending`}><span className="store-feature-number">{number}</span><div><span className="store-feature-label">Coming together</span><h3>More Guild work is on the way.</h3><a href="/products">Browse the collection ↗</a></div></div>;
  return <a className={`store-feature store-feature-${kind}`} href={url(product)}><ProductPhoto product={product} featured/><span className="store-feature-number">{number}</span><div className="store-feature-caption"><span className="store-feature-label">{categoryLabel(product)} <span aria-hidden="true">—</span> {product.body.type==='digital'?'Digital':'Physical'}</span><h3>{product.body.title}</h3><div className="store-feature-price">{price(product)} <span aria-hidden="true">↗</span></div></div></a>;
}

export function StorefrontHome({preview}:{preview:boolean}){
  const [products,setProducts]=useState<StoreProduct[]>([]),[error,setError]=useState(''),[degraded,setDegraded]=useState(false),[loading,setLoading]=useState(true);
  useEffect(()=>{const controller=new AbortController();fetch('/api/v1/catalog/products',{signal:controller.signal}).then(async response=>{const data=await response.json();if(!response.ok)throw new Error(data.error?.message||'Catalog unavailable');return data as CatalogResponse}).then(data=>{setProducts(data.items);setDegraded(!!data.degraded?.shopifyUnavailable);setLoading(false)}).catch(e=>{if(e.name!=='AbortError'){setError(e.message);setLoading(false)}});return()=>controller.abort()},[]);
  const featured=selectFeatured(products);
  return <main className="store-home">
    <section className="shell store-intro"><div className="store-intro-copy"><span className="eyebrow">RaidGuild / The shop</span><h1>Made by the Guild.<br/><em>Carried into your world.</em></h1><p>Wear the work. Read the stories. Keep a little piece of the Guild close by.</p><div className="store-intro-actions"><a className="store-main-link" href="/products">Explore all products <span aria-hidden="true">↗</span></a><span className="store-intro-note">Physical goods & digital editions</span></div></div><div className="store-intro-seal" aria-hidden="true"><img src="/crossed-swords.svg" alt=""/><span>RAIDGUILD / GOODS & OBJECTS</span></div></section>
    <section className="shell store-featured" aria-labelledby="store-featured-title"><div className="store-section-heading"><div><span className="eyebrow">01 / Curated by the Guild</span><h2 id="store-featured-title">Featured offerings</h2></div><a href="/products">See all products <span aria-hidden="true">↗</span></a></div>
      {degraded&&<div className="notice" role="alert">The physical catalog is temporarily unavailable. Digital editions remain available.</div>}
      {error?<div className="notice" role="alert">{error}</div>:loading?<div className="store-feature-loading" aria-live="polite">Loading the collection…</div>:<div className="store-feature-grid"><FeatureTile product={featured.lead} number="01" kind="lead"/><div className="store-feature-stack"><FeatureTile product={featured.guide} number="02" kind="small"/><FeatureTile product={featured.glass} number="03" kind="small"/></div></div>}
    </section>
    <section className="shell store-explore" aria-labelledby="store-explore-title"><div><span className="eyebrow">02 / Find your corner</span><h2 id="store-explore-title">Explore the collection</h2></div><div className="store-category-links">{CATALOG_CATEGORIES.map((category,index)=><a href={`/products?category=${category.id}`} key={category.id}><span>0{index+1}</span><strong>{category.label}</strong><span aria-hidden="true">↗</span></a>)}</div></section>
    <section className="shell store-outro" aria-labelledby="monthly-bounty-title">
      <span className="eyebrow">Monthly product bounty</span>
      <h2 id="monthly-bounty-title">Build something for the Guild.</h2>
      <p>Design merch, make something by hand, or build a digital product? Submit your own design or product for consideration in the monthly bounty contest.</p>
      <a href="/studio">Submit in Creator Studio <span aria-hidden="true">↗</span></a>
      <small>Sign in through RaidGuild Portal to submit.</small>
    </section>
    <section className="shell store-outro"><span className="eyebrow">Goods with a story</span><p>Created by members and friends of RaidGuild. Browse every piece, from things to wear to pages worth keeping.</p><a href="/products">See all products ↗</a>{!preview&&<small>Demo products and purchases are simulated.</small>}</section>
  </main>;
}

type Filters={q:string;category:string;type:string;sort:string};
const categories=['all',...CATALOG_CATEGORIES.map(item=>item.id)];
const types=['all','physical','digital'];
const sorts=['default','title','price_asc','price_desc'];
const valid=(value:string|null,options:string[])=>value&&options.includes(value)?value:'all';

function CatalogContents({preview}:{preview:boolean}){
  const router=useRouter(),searchParams=useSearchParams();
  const paramsString=searchParams.toString();
  const filters:Filters={q:(searchParams.get('q')||'').slice(0,100),category:valid(searchParams.get('category'),categories),type:valid(searchParams.get('type'),types),sort:searchParams.get('sort')&&sorts.includes(searchParams.get('sort')!)?searchParams.get('sort')!:'default'};
  const [query,setQuery]=useState(filters.q),[products,setProducts]=useState<StoreProduct[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[degraded,setDegraded]=useState(false);
  useEffect(()=>setQuery(filters.q),[filters.q]);
  function update(next:Partial<Filters>){const params=new URLSearchParams(window.location.search);const changes='q' in next?next:{...next,q:query};for(const [key,value] of Object.entries(changes)){if(!value||(key==='category'||key==='type')&&value==='all'||key==='sort'&&value==='default')params.delete(key);else params.set(key,value)}const href=`/products${params.size?'?'+params.toString():''}`;if(href!==window.location.pathname+window.location.search){if(Object.keys(next).length===1&&'q' in next)router.replace(href,{scroll:false});else router.push(href,{scroll:false})}}
  useEffect(()=>{if(query===filters.q)return;const timer=setTimeout(()=>update({q:query}),250);return()=>clearTimeout(timer)},[query,filters.q]);
  useEffect(()=>{const controller=new AbortController(),params=new URLSearchParams({q:filters.q,category:filters.category,type:filters.type,sort:filters.sort});setLoading(true);fetch(`/api/v1/catalog/products?${params}`,{signal:controller.signal}).then(async response=>{const data=await response.json();if(!response.ok)throw new Error(data.error?.message||'Catalog unavailable');return data as CatalogResponse}).then(data=>{setProducts(data.items);setDegraded(!!data.degraded?.shopifyUnavailable);setError('');setLoading(false)}).catch(e=>{if(e.name!=='AbortError'){setError(e.message);setLoading(false)}});return()=>controller.abort()},[paramsString]);
  function controls(){return <div className="store-filter-controls"><div className="store-filter-group"><div className="store-filter-label">Category</div>{categories.map(category=><button type="button" key={category} aria-pressed={filters.category===category} onClick={()=>update({category})}>{category==='all'?'All products':CATALOG_CATEGORIES.find(item=>item.id===category)?.label}<span aria-hidden="true">↗</span></button>)}</div><div className="store-filter-group"><div className="store-filter-label">Format</div>{types.map(type=><button type="button" key={type} aria-pressed={filters.type===type} onClick={()=>update({type})}>{type==='all'?'All formats':type==='physical'?'Physical goods':'Digital editions'}</button>)}</div></div>}
  return <main className="shell store-catalog"><div className="store-catalog-heading"><span className="eyebrow">The full collection / 02</span><h1>Explore all products.</h1><p>Objects, stories and tools from across the Guild.</p></div><div className="store-catalog-layout"><aside className="store-sidebar" aria-label="Catalog filters"><div className="store-sidebar-sticky"><div className="store-sidebar-title">Browse <span aria-hidden="true">✦</span></div>{controls()}</div></aside><div className="store-catalog-main"><div className="store-catalog-toolbar"><label className="field store-search">Search products<input type="search" value={query} onChange={event=>setQuery(event.target.value.slice(0,100))} placeholder="Search the Guild store" maxLength={100}/></label><label className="field store-sort">Sort by<select value={filters.sort} onChange={event=>update({sort:event.target.value})}><option value="default">Store order</option><option value="title">Name</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select></label></div><details className="store-mobile-filters"><summary>Filters {filters.category!=='all'||filters.type!=='all'?<span aria-hidden="true">●</span>:null}</summary>{controls()}</details><div className="store-catalog-count" aria-live="polite">{loading?'Loading products…':`${products.length} ${products.length===1?'product':'products'}`}</div>{degraded&&<div className="notice" role="alert">The physical catalog is temporarily unavailable. Digital editions remain visible.</div>}{error?<div className="notice" role="alert">{error}</div>:loading?<div className="store-catalog-loading">Loading the collection…</div>:products.length?<div className="store-product-grid">{products.map(product=><StoreProductCard product={product} preview={preview} key={product.id}/>)}</div>:<div className="store-empty"><span aria-hidden="true">✦</span><h2>No matching products yet.</h2><p>Try a different category or search term.</p><button onClick={()=>router.push('/products',{scroll:false})}>Clear filters</button></div>}</div></div></main>;
}

export function StorefrontCatalog({preview}:{preview:boolean}){return <Suspense fallback={<main className="shell section">Loading products…</main>}><CatalogContents preview={preview}/></Suspense>}
