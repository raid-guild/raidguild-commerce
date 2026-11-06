'use client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@raidguild/brand-system/components';
import {ProductDescription,ProductGallery, type ProductBody, type ProductImage} from './product-detail';
import {LatestRequest} from './latest-request';

type Product = {id:string;slug:string;body:{title:string;description:string;descriptionHtml?:string;details?:ProductBody['details'];image:string;images?:ProductImage[];type:string;priceMinor:number;currency:string;pricing?:{suggestedMinor:number;minimumMinor:number};variants?:{id:string;title:string;available:boolean;priceMinor:number;currency:string;image?:ProductImage}[]}};
type Quote={id:string;status:string;reason:string|null;finalMinor:number|null;baseMinor:number;discountBps:number;discountMinor?:number;tier?:'guest'|'portal'|'member';floorApplied?:boolean};
type Config={freeClaimReady:boolean;portalLaunchUrl:string|null;checkoutEnabled:boolean};
const money=(minor:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(minor/100);
async function api(path:string,method='GET',body?:unknown,signal?:AbortSignal){const res=await fetch(`/api/v1/${path}`,{method,signal,headers:{'Content-Type':'application/json',...(method==='POST'?{'Idempotency-Key':crypto.randomUUID()}: {})},body:body===undefined?undefined:JSON.stringify(body)});const data=await res.json();if(!res.ok)throw new Error(data.error?.message||'Request failed');return data;}
function friendly(error:unknown):string { const code=(error as Error).message; if(code==='PORTAL_LOGIN_REQUIRED')return 'Open Commerce from RaidGuild Portal, then try again.'; if(code==='PHYSICAL_PRICE_CHANGED')return 'Your price or eligibility changed. Please request a fresh quote.'; if(code==='FREE_CLAIM_NOT_READY'||code==='DIGITAL_ASSET_UNAVAILABLE'||code==='DIGITAL_ASSET_CHECKSUM_MISMATCH')return 'Free PDF claims are still being set up.'; return code.replaceAll('_',' ').toLowerCase(); }

export default function PricingProductPage({slug}:{slug:string}){
  const [product,setProduct]=useState<Product|null>(null);
  const [loadedSlug,setLoadedSlug]=useState('');
  const [me,setMe]=useState<{portalAuthenticated:boolean;portalMember:boolean}|null>(null);
  const [config,setConfig]=useState<Config|null>(null);
  const [amount,setAmount]=useState('5.00'),[variantId,setVariantId]=useState('');
  const [email,setEmail]=useState(''),[recentCheckout,setRecentCheckout]=useState(''),[recentPhysicalCheckout,setRecentPhysicalCheckout]=useState(''),[checkoutStatus,setCheckoutStatus]=useState('');
  const [quote,setQuote]=useState<Quote|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const quoteRequest=useRef(new LatestRequest());
  function invalidateQuote(){quoteRequest.current.cancel();setQuote(null);setBusy(false)}
  useEffect(()=>{
    const controller=new AbortController();
    invalidateQuote();setProduct(null);setLoadedSlug('');setVariantId('');setAmount('5.00');setMessage('');
    api(`catalog/products/${encodeURIComponent(slug)}`,'GET',undefined,controller.signal).then((p:Product)=>{
      if(controller.signal.aborted)return;
      setProduct(p);setLoadedSlug(slug);setVariantId(p.body.variants?.find(v=>v.available)?.id||'');
      if(p.body.pricing)setAmount((p.body.pricing.suggestedMinor/100).toFixed(2));
    }).catch(e=>{if(!controller.signal.aborted){setLoadedSlug(slug);setMessage(friendly(e))}});
    api('me','GET',undefined,controller.signal).then(value=>{if(!controller.signal.aborted)setMe(value)}).catch(()=>{});
    api('config','GET',undefined,controller.signal).then(value=>{if(!controller.signal.aborted)setConfig(value)}).catch(()=>{});
    const prior=sessionStorage.getItem('rg_field_guide_checkout');if(prior)setRecentCheckout(prior);
    const physicalPrior=sessionStorage.getItem(`rg_physical_test_checkout_${slug}`);if(physicalPrior)setRecentPhysicalCheckout(physicalPrior);
    return()=>{controller.abort();quoteRequest.current.cancel()};
  },[slug]);
  async function getQuote(){if(!product||loadedSlug!==slug)return;invalidateQuote();const requestState=quoteRequest.current.begin();setBusy(true);setMessage('');try{
    const isSuggested=!!product.body.pricing;
    if(isSuggested&&!/^\d+(\.\d{1,2})?$/.test(amount))throw new Error('Enter an amount in dollars and cents.');
    const request=isSuggested?{productId:product.id,amountMinor:Math.round(Number(amount)*100)}:{productId:product.id,variantId,checkoutIntent:'shopify_test'};
    const result=await api('pricing/quotes','POST',request,requestState.signal);
    if(requestState.isCurrent())setQuote(result);
  }catch(e){if(requestState.isCurrent())setMessage(friendly(e))}finally{if(requestState.isCurrent())setBusy(false)}}
  async function claim(){if(!quote)return;setBusy(true);try{await api('digital/free-claims','POST',{quoteId:quote.id});window.location.assign('/library')}catch(e){setMessage(friendly(e))}finally{setBusy(false)}}
  async function buy(){if(!quote||quote.status!=='ready_paid')return;setBusy(true);setMessage('');try{const out=await api('digital/paid-checkouts','POST',{quoteId:quote.id,email});sessionStorage.setItem('rg_field_guide_checkout',out.id);window.location.assign(out.checkoutUrl)}catch(e){setMessage(friendly(e));setBusy(false)}}
  async function buyPhysical(){if(!quote||quote.status!=='ready_physical_test')return;setBusy(true);setMessage('');try{const out=await api('physical/test-checkouts','POST',{quoteId:quote.id,email});sessionStorage.setItem(`rg_physical_test_checkout_${slug}`,out.id);window.location.assign(out.checkoutUrl)}catch(e){setMessage(friendly(e));setBusy(false)}}
  async function refreshPhysical(){if(!recentPhysicalCheckout)return;setBusy(true);try{const result=await api(`physical/test-checkouts/${encodeURIComponent(recentPhysicalCheckout)}`);setMessage(result.status==='paid'?'Test payment confirmed. Shopify handles the order and fulfillment.':result.status==='refunded'?'Test order refunded.':'Shopify has not confirmed this test payment yet. Check again shortly.')}catch(e){setMessage(friendly(e))}finally{setBusy(false)}}
  async function refreshPurchase(){if(!recentCheckout)return;setBusy(true);try{const result=await api(`digital/paid-checkouts/${encodeURIComponent(recentCheckout)}`);setCheckoutStatus(result.status);if(result.status==='paid')setMessage('Payment confirmed. Check your email for the access link, or open your library if signed in.');else if(result.status==='refunded')setMessage('This purchase was refunded.');else setMessage('Shopify has not confirmed payment yet. You can check again shortly.')}catch(e){setMessage(friendly(e))}finally{setBusy(false)}}
  if(!product||loadedSlug!==slug)return <main className="shell section"><p role="alert">{loadedSlug===slug?message:'Loading product…'}</p></main>;
  const suggested=!!product.body.pricing;
  return <main className="shell section"><div className="two-col"><ProductGallery body={product.body} variantId={variantId}/><div className="stack" style={{alignContent:'start'}}><span className="eyebrow">{product.body.type} / Catalog preview</span><h1 style={{fontSize:52}}>{product.body.title}</h1><ProductDescription body={product.body}/><strong className="price">{suggested?`Suggested ${money(product.body.pricing!.suggestedMinor)}`:money(product.body.priceMinor)}</strong>
    <div className="panel stack"><h3>{suggested?'Choose your contribution':'Check your price'}</h3>
    {suggested?<><div className="row" style={{justifyContent:'flex-start',gap:8,flexWrap:'wrap'}}>{[0,500,1000,2500].map(value=><button key={value} type="button" disabled={value===0&&!config?.freeClaimReady} onClick={()=>{setAmount((value/100).toFixed(2));invalidateQuote()}}>{money(value)}</button>)}</div><label className="field">Custom amount (USD)<input type="number" min="0" max="100000" step="0.01" value={amount} onChange={e=>{setAmount(e.target.value);invalidateQuote()}}/></label><p className="muted">{config?.freeClaimReady?'Minimum $0.00 with a RaidGuild Portal sign-in.':'Free claims are awaiting Portal and file setup.'} {config?.checkoutEnabled?'Paid purchases continue to Shopify checkout.':'Paid checkout is being set up.'}</p></>:<><label className="field">Variant<select value={variantId} onChange={e=>{setVariantId(e.target.value);invalidateQuote()}}>{product.body.variants?.filter(v=>v.available).map(v=><option key={v.id} value={v.id}>{v.title} · {money(v.priceMinor)}</option>)}</select></label><p className="muted">RaidGuild members receive up to 25% off; other Portal shoppers receive up to 2.5% off. Prices never fall below verified cost. Shipping and tax are calculated by Shopify after you enter your address. This is a test checkout; provider fulfillment remains on hold.</p>{!me?.portalAuthenticated&&config?.portalLaunchUrl&&<a href={config.portalLaunchUrl}>Open from RaidGuild Portal to check your price ↗</a>}</>}
    <Button disabled={busy||(!suggested&&!variantId)||(suggested&&Number(amount)===0&&!config?.freeClaimReady)} onClick={getQuote}>{busy?'Checking…':'Get price quote'}</Button>
    {quote&&<div className="notice" role="status">{quote.finalMinor!==null&&<strong>{money(quote.finalMinor)}{!suggested?' before shipping and tax':''}</strong>}{!suggested&&quote.status==='ready_physical_test'&&<p>Retail {money(quote.baseMinor)} · {quote.tier==='member'?'Member 25% tier':quote.tier==='portal'?'Portal 2.5% tier':'Guest price'} · Saved {money(quote.discountMinor||0)}{quote.floorApplied?' (limited by verified cost)':''}</p>}<p>{quote.status==='ready_free'?'Free Portal claim is ready.':quote.status==='ready_paid'?'Your contribution is ready for Shopify checkout. Any applicable tax is shown there.':quote.status==='ready_physical_test'?'Simulation only: continue to Shopify test checkout. Shipping and tax are additional.' :quote.status==='physical_test_unavailable'?quote.reason==='PROVIDER_HOLD_OR_SHIPPING_UNVERIFIED'?'Test checkout awaits provider hold and buyer-paid shipping evidence.':quote.reason==='COST_OR_SHIPPING_UNVERIFIED'?'Checkout awaits verified supplier cost and buyer-paid shipping for this variant.':'Test checkout is unavailable: '+friendly(new Error(quote.reason||'not ready')):quote.status==='cost_unverified'?'A discount is unavailable until supplier costs and buyer-paid shipping are verified.':quote.status==='below_cost'?'The current retail price is below verified cost. This product cannot be quoted.':quote.status==='below_payment_cost'?'That amount is below payment processing cost. Choose $0 with Portal sign-in or a larger contribution.':'Paid checkout is not available yet.'}</p>{quote.status==='ready_free'&&<Button disabled={busy} onClick={claim}>Claim PDF</Button>}{quote.status==='ready_physical_test'&&<><label className="field">Checkout email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><Button disabled={busy||!email.includes('@')} onClick={buyPhysical}>Continue to test checkout</Button></>}{quote.status==='ready_paid'&&<><label className="field">Receipt email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><Button disabled={busy||!email.includes('@')} onClick={buy}>Continue to Shopify</Button></>}</div>}
    {!suggested&&recentPhysicalCheckout&&<div className="notice"><strong>Recent test order</strong><p>Check whether Shopify confirmed the test payment.</p><Button disabled={busy} onClick={refreshPhysical}>Check test order status</Button></div>}
    {suggested&&recentCheckout&&<div className="notice"><strong>Recent PDF purchase</strong><p>Check whether Shopify has confirmed your payment.</p><Button disabled={busy} onClick={refreshPurchase}>Check purchase status</Button>{checkoutStatus==='paid'&&<p><a href="/library">Open your library →</a></p>}</div>}
    {suggested&&config?.freeClaimReady&&!me?.portalAuthenticated&&<p className="muted">{config.portalLaunchUrl?<a href={config.portalLaunchUrl}>Sign in through RaidGuild Portal ↗</a>:'Open Commerce from RaidGuild Portal to claim a free copy.'}</p>}{message&&<p role="alert" className="notice">{message}</p>}
    </div></div></div></main>;
}
