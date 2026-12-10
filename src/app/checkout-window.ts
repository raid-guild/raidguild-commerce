/** Reserve a tab during the click gesture, before the checkout API request starts. */
export function reserveCheckoutWindow(browser:Pick<Window,'open'|'location'>,productSlug:string):Window|null {
  const tab=browser.open('about:blank','_blank');
  if(!tab)return null;
  try{
    tab.opener=null;
    const doc=tab.document;
    const main=doc.createElement('main');
    main.style.cssText='font:16px system-ui,sans-serif;max-width:36rem;margin:12vh auto;padding:2rem;line-height:1.5';
    const heading=doc.createElement('h1');heading.textContent='Preparing checkout…';main.append(heading);
    const note=doc.createElement('p');note.textContent='Keep this tab open while we prepare your Shopify checkout.';main.append(note);
    const home=doc.createElement('a');home.href=new URL('/',browser.location.origin).href;home.textContent='Return to storefront';main.append(home);
    main.append(doc.createTextNode(' · '));
    const product=doc.createElement('a');product.href=new URL(`/products/${encodeURIComponent(productSlug)}`,browser.location.origin).href;product.textContent='Return to product';main.append(product);
    doc.body.replaceChildren(main);
    doc.title='Preparing checkout';
  }catch{
    // The reserved tab still exists; navigation below may work even if its placeholder could not be painted.
  }
  return tab;
}

export function validCheckoutUrl(raw:unknown):string|null {
  if(typeof raw!=='string')return null;
  try{
    const url=new URL(raw);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}

export function navigateCheckoutWindow(tab:Window|null,url:string):boolean {
  if(!tab||tab.closed)return false;
  try{if(tab.location.href!=='about:blank')return false;tab.location.replace(url);return true}catch{return false}
}

export function closePendingCheckoutWindow(tab:Window|null):void {
  try{if(tab&&!tab.closed&&tab.location.href==='about:blank')tab.close()}catch{}
}

export type CheckoutChoice={enabled:boolean;recipient:string;confirmed:boolean};
export type ReadyCheckout={id:string;quoteId:string;checkoutUrl:string;collectibleChoice:CheckoutChoice;collectiblePending:boolean};
type Common={browser:Pick<Window,'open'|'location'>;slug:string;isCurrent:()=>boolean;setPending:(tab:Window|null)=>void;onMessage:(message:string)=>void;friendly:(error:unknown)=>string};

export async function preparePaidCheckout(input:Common&{
  quoteId?:string;choice:CheckoutChoice;create:()=>Promise<{id:unknown;checkoutUrl:unknown;quoteId?:string}>;
  saveCollectible:(id:string,choice:CheckoutChoice)=>Promise<unknown>;
  onRecent:(id:string)=>void;onReady:(ready:ReadyCheckout)=>void;
}):Promise<void>{
  const tab=reserveCheckoutWindow(input.browser,input.slug);
  input.setPending(tab);
  try{
    const out=await input.create();
    if(!input.isCurrent()){closePendingCheckoutWindow(tab);return}
    if(typeof out.id!=='string'||!out.id)throw new Error('Shopify returned an invalid checkout.');
    input.onRecent(out.id);
    const checkoutUrl=validCheckoutUrl(out.checkoutUrl);
    if(!checkoutUrl)throw new Error('Shopify returned an invalid checkout link. Check the recent order status before trying again.');
    const quoteId=out.quoteId||input.quoteId;
    if(!quoteId)throw new Error('Checkout quote was not returned.');
    const ready={id:out.id,quoteId,checkoutUrl,collectibleChoice:input.choice,collectiblePending:input.choice.enabled};
    input.onReady(ready);
    if(input.choice.enabled){
      try{await input.saveCollectible(out.id,input.choice)}catch(e){
        if(input.isCurrent())input.onMessage('Your checkout is ready, but the collectible request could not be confirmed: '+input.friendly(e)+'. You can retry it below or continue to checkout; any saved request can be reviewed from Collectibles.');
        closePendingCheckoutWindow(tab);return;
      }
      if(!input.isCurrent()){closePendingCheckoutWindow(tab);return}
      input.onReady({...ready,collectiblePending:false});
    }
    if(!navigateCheckoutWindow(tab,checkoutUrl))input.onMessage('Your checkout is ready. Open it using the link below.');
  }catch(e){closePendingCheckoutWindow(tab);if(input.isCurrent())input.onMessage(input.friendly(e))}
  finally{input.setPending(null)}
}

export async function retryCheckoutCollectible(input:Common&{
  ready:ReadyCheckout;saveCollectible:(id:string,choice:CheckoutChoice)=>Promise<unknown>;onReady:(ready:ReadyCheckout)=>void;
}):Promise<void>{
  const tab=reserveCheckoutWindow(input.browser,input.slug);
  input.setPending(tab);
  try{
    await input.saveCollectible(input.ready.id,input.ready.collectibleChoice);
    if(!input.isCurrent()){closePendingCheckoutWindow(tab);return}
    input.onReady({...input.ready,collectiblePending:false});
    if(!navigateCheckoutWindow(tab,input.ready.checkoutUrl))input.onMessage('Your checkout is ready. Open it using the link below.');
  }catch(e){closePendingCheckoutWindow(tab);if(input.isCurrent())input.onMessage('The collectible request could not be confirmed: '+input.friendly(e)+'. You can still open checkout below.');}
  finally{input.setPending(null)}
}
