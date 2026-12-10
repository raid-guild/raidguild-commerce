'use client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@raidguild/brand-system/components';
import {ProductCompanion,ProductDescription,ProductGallery, type ProductBody, type ProductImage} from './product-detail';
import {CollectibleOption,PurchaseCollectible,saveCollectibleChoice,type NftChoice} from './collectibles';
import {LatestRequest} from './latest-request';
import {closePendingCheckoutWindow,navigateCheckoutWindow,preparePaidCheckout,reserveCheckoutWindow,retryCheckoutCollectible,type ReadyCheckout} from './checkout-window';
import {createSuggestedCheckout,type SuggestedIntent} from './suggested-checkout';

type Product = {id:string;slug:string;body:{title:string;description:string;descriptionHtml?:string;details?:ProductBody['details'];companion?:ProductBody['companion'];image:string;images?:ProductImage[];type:string;priceMinor:number;currency:string;pricing?:{suggestedMinor:number;minimumMinor:number};variants?:{id:string;title:string;available:boolean;priceMinor:number;currency:string;image?:ProductImage}[]}};
type Quote={id:string;status:string;reason:string|null;finalMinor:number|null;baseMinor:number;discountBps:number;discountMinor?:number;tier?:'guest'|'portal'|'member';floorApplied?:boolean};
type Config={physicalCheckoutMode?:'shopify_test'|'live'|null;physicalCheckoutReadiness?:string[];duneFreeReady?:boolean;dunePaidReady?:boolean;cookiejarSupporterReady?:boolean;discounts?:{authenticatedBps:number;memberBps:number};freeClaimReady:boolean;portalLaunchUrl:string|null;checkoutEnabled:boolean;nftReceipts?:{enabled:boolean}};
const DUNE_PASS_ID='rg:digital:dune-relay-pass';
const COOKIEJAR_SUPPORTER_ID='rg:digital:cookiejar-supporter-pass';
const money=(minor:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(minor/100);
async function api(path:string,method='GET',body?:unknown,signal?:AbortSignal,requestKey?:string){const res=await fetch(`/api/v1/${path}`,{method,signal,headers:{'Content-Type':'application/json',...(method==='POST'?{'Idempotency-Key':requestKey||crypto.randomUUID()}: {})},body:body===undefined?undefined:JSON.stringify(body)});const data=await res.json();if(!res.ok)throw new Error(data.error?.message||'Request failed');return data;}
function friendly(error:unknown):string { const code=(error as Error).message; if(code==='PORTAL_LOGIN_REQUIRED')return 'Open Commerce from RaidGuild Portal, then try again.'; if(code==='PHYSICAL_PRICE_CHANGED')return 'Your price or eligibility changed. Please request a fresh quote.'; if(code==='FREE_CLAIM_NOT_READY'||code==='DIGITAL_ASSET_UNAVAILABLE'||code==='DIGITAL_ASSET_CHECKSUM_MISMATCH')return 'Free PDF claims are still being set up.'; return code.replaceAll('_',' ').toLowerCase(); }

export default function PricingProductPage({slug}:{slug:string}){
  const [product,setProduct]=useState<Product|null>(null);
  const [loadedSlug,setLoadedSlug]=useState('');
  const [me,setMe]=useState<{portalAuthenticated:boolean;portalMember:boolean;dunePassActive?:boolean}|null>(null);
  const [config,setConfig]=useState<Config|null>(null);
  const [amount,setAmount]=useState('5.00'),[variantId,setVariantId]=useState('');
  const [email,setEmail]=useState(''),[recentCheckout,setRecentCheckout]=useState(''),[recentPhysicalCheckout,setRecentPhysicalCheckout]=useState(''),[checkoutStatus,setCheckoutStatus]=useState('');
  const [quote,setQuote]=useState<Quote|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [nftChoice,setNftChoice]=useState<NftChoice>({enabled:false,recipient:'',confirmed:false});
  const [handoff,setHandoff]=useState<ReadyCheckout|null>(null);
  const quoteRequest=useRef(new LatestRequest());
  const checkoutRun=useRef(0),checkoutBusy=useRef(false),pendingWindow=useRef<Window|null>(null);
  const suggestedIntent=useRef<SuggestedIntent|null>(null);
  function invalidateQuote(){quoteRequest.current.cancel();suggestedIntent.current=null;setQuote(null);setHandoff(null);setBusy(false)}
  useEffect(()=>{
    const controller=new AbortController();
    invalidateQuote();setHandoff(null);setNftChoice({enabled:false,recipient:'',confirmed:false});setProduct(null);setLoadedSlug('');setVariantId('');setAmount('5.00');setMessage('');
    api(`catalog/products/${encodeURIComponent(slug)}`,'GET',undefined,controller.signal).then((p:Product)=>{
      if(controller.signal.aborted)return;
      setProduct(p);setLoadedSlug(slug);setVariantId(p.body.variants?.find(v=>v.available)?.id||'');
      if(p.body.pricing)setAmount(p.id===DUNE_PASS_ID?'0.00':(p.body.pricing.suggestedMinor/100).toFixed(2));
    }).catch(e=>{if(!controller.signal.aborted){setLoadedSlug(slug);setMessage(friendly(e))}});
    api('me','GET',undefined,controller.signal).then(value=>{if(!controller.signal.aborted)setMe(value)}).catch(()=>{});
    api('config','GET',undefined,controller.signal).then(value=>{if(!controller.signal.aborted)setConfig(value)}).catch(()=>{});
    const prior=sessionStorage.getItem(slug==='dune-relay-pass'?'rg_dune_pass_checkout':slug==='cookiejar-supporter-pass'?'rg_cookiejar_supporter_checkout':'rg_field_guide_checkout');setRecentCheckout(prior||'');setCheckoutStatus('');
    const physicalPrior=sessionStorage.getItem(`rg_physical_checkout_${slug}`)||sessionStorage.getItem(`rg_physical_test_checkout_${slug}`);if(physicalPrior)setRecentPhysicalCheckout(physicalPrior);
    return()=>{controller.abort();quoteRequest.current.cancel();checkoutRun.current++;checkoutBusy.current=false;closePendingCheckoutWindow(pendingWindow.current);pendingWindow.current=null};
  },[slug]);
  async function getQuote(){if(!product||loadedSlug!==slug)return;invalidateQuote();const requestState=quoteRequest.current.begin();setBusy(true);setMessage('');try{
    const isSuggested=!!product.body.pricing;
    if(isSuggested&&!/^\d+(\.\d{1,2})?$/.test(amount))throw new Error('Enter an amount in dollars and cents.');
    const request=isSuggested?{productId:product.id,amountMinor:Math.round(Number(amount)*100)}:{productId:product.id,variantId,checkoutIntent:config?.physicalCheckoutMode||'shopify_test'};
    const result=await api('pricing/quotes','POST',request,requestState.signal);
    if(requestState.isCurrent())setQuote(result);
  }catch(e){if(requestState.isCurrent())setMessage(friendly(e))}finally{if(requestState.isCurrent())setBusy(false)}}
  async function submitSuggested(){
    if(checkoutBusy.current||!product||!product.body.pricing||loadedSlug!==slug||!/^\d+(\.\d{1,2})?$/.test(amount))return;
    const amountMinor=Math.round(Number(amount)*100),productId=product.id,checkoutSlug=slug,choice={...nftChoice};
    if(amountMinor<product.body.pricing.minimumMinor||amountMinor>10_000_000||amountMinor>0&&(!email.includes('@')||choice.enabled&&!choice.confirmed))return;
    if(handoff&&suggestedIntent.current?.quoteId===handoff.quoteId){
      const tab=reserveCheckoutWindow(window,slug);
      if(!navigateCheckoutWindow(tab,handoff.checkoutUrl)){closePendingCheckoutWindow(tab);setMessage('Your checkout is ready. Open it using the link below.')}
      return;
    }
    checkoutBusy.current=true;const run=++checkoutRun.current;const current=()=>run===checkoutRun.current;
    setBusy(true);setMessage('');
    try{
      if(amountMinor===0){
        const quote=await api('pricing/quotes','POST',{productId,amountMinor});
        if(!current())return;
        if(quote.status!=='ready_free'||!quote.id)throw new Error(quote.reason||'Free claim is unavailable.');
        const result=await api('digital/free-claims','POST',{quoteId:quote.id});
        if(current())window.location.assign(productId===DUNE_PASS_ID?result.returnUrl:'/library');
        return;
      }
      const intentKey=JSON.stringify([productId,amountMinor,email.trim().toLowerCase()]);
      await preparePaidCheckout({browser:window,slug:checkoutSlug,choice,isCurrent:current,
        setPending:tab=>{if(current())pendingWindow.current=tab},onMessage:setMessage,friendly,
        create:()=>createSuggestedCheckout({intent:suggestedIntent,key:intentKey,isCurrent:current,newKey:()=>crypto.randomUUID(),
          quote:key=>api('pricing/quotes','POST',{productId,amountMinor},undefined,key),
          checkout:(quoteId,key)=>api('digital/paid-checkouts','POST',{quoteId,email},undefined,key)}),
        saveCollectible:saveCollectibleChoice,
        onRecent:id=>{sessionStorage.setItem(productId===DUNE_PASS_ID?'rg_dune_pass_checkout':productId===COOKIEJAR_SUPPORTER_ID?'rg_cookiejar_supporter_checkout':'rg_field_guide_checkout',id);setRecentCheckout(id)},
        onReady:setHandoff});
    }catch(e){if(current())setMessage(friendly(e))}
    finally{if(current()){pendingWindow.current=null;checkoutBusy.current=false;setBusy(false)}}
  }
  async function openPaidCheckout(kind:'digital'|'physical'){
    if(checkoutBusy.current||!quote||!email.includes('@')||(nftChoice.enabled&&!nftChoice.confirmed))return;
    if(kind==='digital'&&quote.status!=='ready_paid')return;
    if(kind==='physical'&&!['ready_physical_test','ready_physical_live'].includes(quote.status))return;
    if(handoff?.quoteId===quote.id){
      const tab=reserveCheckoutWindow(window,slug);
      if(!navigateCheckoutWindow(tab,handoff.checkoutUrl)){closePendingCheckoutWindow(tab);setMessage('Your checkout is ready. Open it using the link below.');}
      return;
    }
    checkoutBusy.current=true;const run=++checkoutRun.current;
    const request={quoteId:quote.id,email},choice={...nftChoice},checkoutSlug=slug,productId=product?.id;
    setBusy(true);setMessage('');
    try{
      await preparePaidCheckout({browser:window,slug:checkoutSlug,quoteId:request.quoteId,choice,
        isCurrent:()=>run===checkoutRun.current,setPending:tab=>{if(run===checkoutRun.current)pendingWindow.current=tab},onMessage:setMessage,friendly,
        create:()=>api(kind==='physical'?'physical/checkouts':'digital/paid-checkouts','POST',request),saveCollectible:saveCollectibleChoice,
        onRecent:id=>{if(kind==='physical'){sessionStorage.setItem(`rg_physical_checkout_${checkoutSlug}`,id);setRecentPhysicalCheckout(id)}else{sessionStorage.setItem(productId===DUNE_PASS_ID?'rg_dune_pass_checkout':productId===COOKIEJAR_SUPPORTER_ID?'rg_cookiejar_supporter_checkout':'rg_field_guide_checkout',id);setRecentCheckout(id)}},
        onReady:setHandoff});
    }
    finally{if(run===checkoutRun.current){pendingWindow.current=null;checkoutBusy.current=false;setBusy(false)}}
  }
  async function retryCollectible(){
    if(!handoff||!handoff.collectiblePending||checkoutBusy.current)return;
    checkoutBusy.current=true;const run=++checkoutRun.current;
    setBusy(true);setMessage('');
    try{
      await retryCheckoutCollectible({browser:window,slug,isCurrent:()=>run===checkoutRun.current,
        setPending:tab=>{if(run===checkoutRun.current)pendingWindow.current=tab},onMessage:setMessage,friendly,
        ready:handoff,saveCollectible:saveCollectibleChoice,onReady:setHandoff});
    }
    finally{if(run===checkoutRun.current){pendingWindow.current=null;checkoutBusy.current=false;setBusy(false)}}
  }
  async function refreshPhysical(){if(!recentPhysicalCheckout)return;setBusy(true);try{const result=await api(`physical/checkouts/${encodeURIComponent(recentPhysicalCheckout)}`);setMessage(result.status==='paid'?'Payment confirmed. Follow fulfillment in your order status.':result.status==='refunded'?'Order refunded.':'Shopify has not confirmed payment yet. Check again shortly.')}catch(e){setMessage(friendly(e))}finally{setBusy(false)}}
  async function refreshPurchase(){if(!recentCheckout)return;setBusy(true);try{const result=await api(`digital/paid-checkouts/${encodeURIComponent(recentCheckout)}`);setCheckoutStatus(result.status);if(result.status==='paid'){if(product?.id===DUNE_PASS_ID){setMe(await api('me'));setMessage('Payment confirmed. Your pass is linked to this Portal account. Open your library or return to Dune Relay.')}else if(product?.id===COOKIEJAR_SUPPORTER_ID)setMessage('Payment confirmed. Your CookieJar support receipt will arrive by email.');else setMessage('Payment confirmed. Check your email for the access link, or open your library if signed in.')}else if(result.status==='refunded')setMessage(product?.id===DUNE_PASS_ID?'This contribution was refunded.':'This purchase was refunded.');else setMessage('Shopify has not confirmed payment yet. You can check again shortly.')}catch(e){setMessage(friendly(e))}finally{setBusy(false)}}
  if(!product||loadedSlug!==slug)return <main className="shell section"><p role="alert">{loadedSlug===slug?message:'Loading product…'}</p></main>;
  const suggested=!!product.body.pricing;const dune=product.id===DUNE_PASS_ID, cookiejar=product.id===COOKIEJAR_SUPPORTER_ID;
  return <main className="shell section"><div className="two-col"><ProductGallery body={product.body} variantId={variantId}/><div className="stack" style={{alignContent:'start'}}><span className="eyebrow">{product.body.type} / Catalog preview</span><h1 className="page-title">{product.body.title}</h1><ProductDescription body={product.body}/><ProductCompanion body={product.body}/><strong className="price">{suggested?`Suggested ${money(product.body.pricing!.suggestedMinor)}`:money(product.body.priceMinor)}</strong>
    {dune&&me?.dunePassActive?<div className="panel stack"><h3>Campaign pass unlocked</h3><p>Your Portal account can play Chapter 5 and future chapters as released.</p><a href="/library">Open your library →</a></div>:<div className="panel stack"><h3>{suggested?'Choose your contribution':'Check your price'}</h3>
    {suggested?<><div className="row" style={{justifyContent:'flex-start',gap:8,flexWrap:'wrap'}}>{(cookiejar?[500,1000,2500]:[0,500,1000,2500]).map(value=><button key={value} type="button" disabled={busy||(value===0?(dune?!config?.duneFreeReady:!config?.freeClaimReady):dune&&!config?.dunePaidReady)} onClick={()=>{setAmount((value/100).toFixed(2));invalidateQuote()}}>{money(value)}</button>)}</div><label className="field">Custom amount (USD)<input disabled={busy} type="number" min={cookiejar?(product.body.pricing!.minimumMinor/100).toFixed(2):'0'} max={dune&&!config?.dunePaidReady?'0':'100000'} step="0.01" value={amount} onChange={e=>{setAmount(e.target.value);invalidateQuote()}}/></label><p className="muted">{cookiejar?`Choose any amount from ${money(product.body.pricing!.minimumMinor)}. Guest checkout is available; no Portal sign-in is required. A purchase is a receipt of support, not a feature unlock.`:dune?config?.duneFreeReady?'Sign in with RaidGuild Portal to unlock the pass. $0 is available.':'Dune Relay pass claims are being set up.':config?.freeClaimReady?'Minimum $0.00 with a RaidGuild Portal sign-in.':'Free claims are awaiting Portal and file setup.'} {cookiejar?config?.cookiejarSupporterReady?'Paid contributions continue to Shopify checkout.':'Paid checkout is being set up.':dune?config?.dunePaidReady?'Optional paid contributions continue to Shopify checkout.':config?.duneFreeReady?'Paid contributions are unavailable right now; choose $0 to unlock.':'Please check back soon.':config?.checkoutEnabled?'Paid purchases continue to Shopify checkout.':'Paid checkout is being set up.'}</p></>:<><label className="field">Variant<select disabled={busy} value={variantId} onChange={e=>{setVariantId(e.target.value);invalidateQuote()}}>{product.body.variants?.filter(v=>v.available).map(v=><option key={v.id} value={v.id}>{v.title} · {money(v.priceMinor)}</option>)}</select></label><p className="muted">{config?.discounts?.memberBps ? `Verified members may receive up to ${config.discounts.memberBps/100}% off and other signed-in shoppers up to ${config.discounts.authenticatedBps/100}% off, subject to verified costs. ` : ''}Shopify calculates shipping and tax after you enter your address. Test orders use a supplier hold; live orders follow the configured supplier route.</p>{!!config?.discounts?.authenticatedBps&&!me?.portalAuthenticated&&config?.portalLaunchUrl&&<a href={config.portalLaunchUrl}>Open from RaidGuild Portal to check your price ↗</a>}</>}
    {suggested&&<>{Number(amount)>0&&<label className="field">Receipt email<input disabled={busy} type="email" autoComplete="email" required value={email} onChange={e=>{setEmail(e.target.value);invalidateQuote()}} placeholder="you@example.com"/></label>}{!dune&&!cookiejar&&Number(amount)>0&&config?.nftReceipts?.enabled&&<fieldset disabled={busy||!!handoff} style={{border:0,margin:0,padding:0}}><CollectibleOption value={nftChoice} onChange={setNftChoice} image={product.body.image}/></fieldset>}<Button disabled={busy||!/^\d+(\.\d{1,2})?$/.test(amount)||Number(amount)*100<product.body.pricing!.minimumMinor||Number(amount)*100>10_000_000||Number(amount)>0&&(!email.includes('@')||nftChoice.enabled&&!nftChoice.confirmed)||dune&&(!me?.portalAuthenticated||(Number(amount)===0?!config?.duneFreeReady:!config?.dunePaidReady))||!dune&&!cookiejar&&Number(amount)===0&&!config?.freeClaimReady} onClick={submitSuggested}>{busy?'Preparing…':Number(amount)===0?dune?'Unlock pass':'Claim PDF':'Open Shopify checkout in a new tab'}</Button></>}
    {!suggested&&<Button disabled={busy||!variantId} onClick={getQuote}>{busy?'Checking…':'Get price quote'}</Button>}
    {!suggested&&quote&&<div className="notice" role="status">{quote.finalMinor!==null&&<strong>{money(quote.finalMinor)}{!suggested?' before shipping and tax':''}</strong>}{!suggested&&['ready_physical_test','ready_physical_live'].includes(quote.status)&&<p>Retail {money(quote.baseMinor)} · {quote.tier==='member'?'Member tier':quote.tier==='portal'?'Signed-in tier':'Guest price'} · Saved {money(quote.discountMinor||0)}{quote.floorApplied?' (limited by verified cost)':''}{quote.tier!=='guest'&&quote.discountBps===0?' · Retail until the cost floor is verified':''}</p>}<p>{quote.status==='ready_free'?'Free Portal claim is ready.':quote.status==='ready_paid'?'Your contribution is ready for Shopify checkout. Any applicable tax is shown there.':quote.status==='ready_physical_test'?'Simulation only: continue to Shopify test checkout. Shipping and tax are additional.':quote.status==='ready_physical_live'?'Continue to Shopify checkout. Shipping and tax are additional.':quote.status==='physical_live_unavailable'?'Checkout is unavailable: '+friendly(new Error(quote.reason||'not ready')):quote.status==='physical_test_unavailable'?quote.reason==='PROVIDER_HOLD_UNVERIFIED'?'Test checkout awaits a confirmed supplier production hold.':'Test checkout is unavailable: '+friendly(new Error(quote.reason||'not ready')):quote.status==='cost_unverified'?'A discount is unavailable until supplier costs and buyer-paid shipping are verified.':quote.status==='below_cost'?'The current retail price is below verified cost. This product cannot be quoted.':quote.status==='below_payment_cost'?cookiejar?'That amount is below the payment processing minimum. Choose a larger contribution.':'That amount is below payment processing cost. Choose $0 with Portal sign-in or a larger contribution.':'Paid checkout is not available yet.'}</p>{!dune&&!cookiejar&&config?.nftReceipts?.enabled&&['ready_paid','ready_physical_test','ready_physical_live'].includes(quote.status)&&<fieldset disabled={busy} style={{border:0,margin:0,padding:0}}><CollectibleOption value={nftChoice} onChange={setNftChoice} image={product.body.variants?.find(v=>v.id===variantId)?.image?.url||product.body.image}/></fieldset>}
    {['ready_physical_test','ready_physical_live'].includes(quote.status)&&<><label className="field">Checkout email<input disabled={busy} type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><Button disabled={busy||!email.includes('@')||(nftChoice.enabled&&!nftChoice.confirmed)} onClick={()=>openPaidCheckout('physical')}>Open {quote.status==='ready_physical_live'?'Shopify':'test'} checkout in a new tab</Button></>}</div>}
    {handoff&&<div className="notice stack"><strong>Checkout ready</strong>{handoff.collectiblePending&&<Button disabled={busy} onClick={retryCollectible}>Try collectible request again</Button>}<a href={handoff.checkoutUrl} target="_blank" rel="noopener noreferrer">Open Shopify checkout in a new tab ↗</a><a href="/">Return to storefront →</a><a href={`/products/${encodeURIComponent(slug)}`}>Return to product →</a></div>}
    {!suggested&&recentPhysicalCheckout&&<div className="notice"><strong>Recent physical order</strong><p>Check payment and fulfillment status.</p><Button disabled={busy} onClick={refreshPhysical}>Check order status</Button>{config?.nftReceipts?.enabled&&<PurchaseCollectible checkoutId={recentPhysicalCheckout}/>}</div>}
    {suggested&&recentCheckout&&<div className="notice"><strong>{dune?'Recent Dune Relay contribution':cookiejar?'Recent CookieJar support':'Recent PDF purchase'}</strong><p>Check whether Shopify has confirmed your payment.</p><Button disabled={busy} onClick={refreshPurchase}>Check payment status</Button>{!dune&&!cookiejar&&config?.nftReceipts?.enabled&&<PurchaseCollectible checkoutId={recentCheckout}/>}{checkoutStatus==='paid'&&<p>{cookiejar?<a href={product.body.companion?.url} target="_blank" rel="noopener noreferrer">Return to CookieJar ↗</a>:<a href="/library">Open your library →</a>}</p>}{checkoutStatus==='paid'&&<Button disabled={busy} onClick={()=>{suggestedIntent.current=null;setHandoff(null);setCheckoutStatus('');setMessage('')}}>Make another contribution</Button>}</div>}
    {suggested&&!cookiejar&&!me?.portalAuthenticated&&<p className="muted">{dune?config?.duneFreeReady&&<a href="/portal/start?return=%2Fproducts%2Fdune-relay-pass">Sign in with RaidGuild Portal ↗</a>:config?.freeClaimReady&&(config.portalLaunchUrl?<a href={config.portalLaunchUrl}>Sign in through RaidGuild Portal ↗</a>:'Open Commerce from RaidGuild Portal to claim a free copy.')}</p>}{message&&<p role="alert" className="notice">{message}</p>}
    </div>}</div></div></main>;
}
