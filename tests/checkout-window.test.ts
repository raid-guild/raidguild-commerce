import {describe,expect,it,vi} from 'vitest';
import {closePendingCheckoutWindow,preparePaidCheckout,retryCheckoutCollectible,validCheckoutUrl,type ReadyCheckout} from '../src/app/checkout-window';

function deferred<T>() {
  let resolve!: (value:T)=>void;
  let reject!: (reason:unknown)=>void;
  const promise=new Promise<T>((res,rej)=>{resolve=res;reject=rej});
  return {promise,resolve,reject};
}

function windowFixture(blocked=false) {
  const tab={closed:false,opener:{},location:{href:'about:blank',replace:vi.fn(function(this:{href:string},url:string){this.href=url})},
    close:vi.fn(function(this:{closed:boolean}){this.closed=true}),
    document:{title:'',createElement:vi.fn((tag:string)=>({tag,style:{cssText:''},href:'',textContent:'',append:vi.fn()})),createTextNode:vi.fn((text:string)=>({text})),body:{replaceChildren:vi.fn()}}};
  const browser={location:{origin:'https://store.example'},open:vi.fn(()=>blocked?null:tab)};
  return {tab,browser};
}

function callbacks(browser:ReturnType<typeof windowFixture>['browser']) {
  const onRecent=vi.fn(),onReady=vi.fn(),onMessage=vi.fn(),setPending=vi.fn();
  const common={browser:browser as unknown as Window,slug:'example-product',quoteId:'quote-1',
    choice:{enabled:false,recipient:'',confirmed:false},isCurrent:()=>true,setPending,onMessage,
    friendly:(error:unknown)=>(error as Error).message,create:vi.fn(async()=>({id:'checkout-1',checkoutUrl:'https://checkout.shopify.com/c/1'})),
    saveCollectible:vi.fn(async()=>undefined),onRecent,onReady};
  return {common,onRecent,onReady,onMessage,setPending};
}

describe('paid checkout tab handoff',()=>{
  it.each(['physical','digital'])('reserves a tab synchronously before %s checkout creation resolves',async kind=>{
    const {tab,browser}=windowFixture();const {common,onRecent,onReady}=callbacks(browser);
    const request=deferred<{id:string;checkoutUrl:string}>();
    common.create=vi.fn(()=>request.promise);
    const pending=preparePaidCheckout(common);
    expect(browser.open).toHaveBeenCalledWith('about:blank','_blank');
    expect(common.create).toHaveBeenCalledOnce();
    expect(tab.opener).toBeNull();
    expect(tab.document.body.replaceChildren).toHaveBeenCalledOnce();
    expect(tab.location.replace).not.toHaveBeenCalled();
    request.resolve({id:`${kind}-checkout`,checkoutUrl:'https://checkout.shopify.com/c/1'});
    await pending;
    expect(onRecent).toHaveBeenCalledWith(`${kind}-checkout`);
    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({id:`${kind}-checkout`,collectiblePending:false}));
    expect(tab.location.replace).toHaveBeenCalledWith('https://checkout.shopify.com/c/1');
  });

  it('keeps the checkout link and identifier if the optional collectible save fails, then retries without recreating checkout',async()=>{
    const first=windowFixture();const {common,onRecent,onReady,onMessage}=callbacks(first.browser);
    common.choice={enabled:true,recipient:'0xabc',confirmed:true};
    common.saveCollectible=vi.fn().mockRejectedValueOnce(new Error('temporarily unavailable')).mockResolvedValueOnce(undefined);
    await preparePaidCheckout(common);
    expect(first.tab.close).toHaveBeenCalledOnce();
    expect(onRecent).toHaveBeenCalledWith('checkout-1');
    const ready=onReady.mock.lastCall?.[0] as ReadyCheckout;
    expect(ready.collectiblePending).toBe(true);
    expect(onMessage.mock.lastCall?.[0]).toContain('continue to checkout');
    const second=windowFixture();
    await retryCheckoutCollectible({...common,browser:second.browser as unknown as Window,ready});
    expect(common.create).toHaveBeenCalledOnce();
    expect(common.saveCollectible).toHaveBeenCalledTimes(2);
    expect(onReady.mock.lastCall?.[0].collectiblePending).toBe(false);
    expect(second.tab.location.replace).toHaveBeenCalledWith(ready.checkoutUrl);
  });

  it('retains an explicit checkout link when the browser blocks the new tab',async()=>{
    const {browser}=windowFixture(true);const {common,onReady,onMessage}=callbacks(browser);
    await preparePaidCheckout(common);
    expect(onReady).toHaveBeenCalledOnce();
    expect(onMessage).toHaveBeenCalledWith('Your checkout is ready. Open it using the link below.');
  });

  it('closes its pending tab when checkout creation fails',async()=>{
    const {tab,browser}=windowFixture();const {common,onReady,onMessage}=callbacks(browser);
    common.create=vi.fn().mockRejectedValue(new Error('request failed'));
    await preparePaidCheckout(common);
    expect(tab.close).toHaveBeenCalledOnce();
    expect(onReady).not.toHaveBeenCalled();
    expect(onMessage).toHaveBeenCalledWith('request failed');
  });

  it('rejects unsafe or malformed checkout URLs while retaining the checkout identifier',async()=>{
    expect(validCheckoutUrl('http://checkout.example/')).toBeNull();
    expect(validCheckoutUrl('javascript:alert(1)')).toBeNull();
    expect(validCheckoutUrl('https://user:pass@checkout.example/')).toBeNull();
    expect(validCheckoutUrl('/relative')).toBeNull();
    const {tab,browser}=windowFixture();const {common,onRecent,onReady,onMessage}=callbacks(browser);
    common.create=vi.fn(async()=>({id:'checkout-1',checkoutUrl:'javascript:alert(1)'}));
    await preparePaidCheckout(common);
    expect(tab.close).toHaveBeenCalledOnce();
    expect(onRecent).toHaveBeenCalledWith('checkout-1');
    expect(onReady).not.toHaveBeenCalled();
    expect(onMessage.mock.lastCall?.[0]).toContain('invalid checkout link');
  });

  it('does not navigate after the product unmounts while the API is pending',async()=>{
    const {tab,browser}=windowFixture();const {common,onRecent,onReady}=callbacks(browser);
    const request=deferred<{id:string;checkoutUrl:string}>();let current=true;
    common.isCurrent=()=>current;common.create=vi.fn(()=>request.promise);
    const pending=preparePaidCheckout(common);
    current=false;
    request.resolve({id:'checkout-1',checkoutUrl:'https://checkout.shopify.com/c/1'});
    await pending;
    expect(tab.close).toHaveBeenCalledOnce();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(onRecent).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
  });

  it('does not overwrite or close a tab after the buyer uses Return to storefront',async()=>{
    const {tab,browser}=windowFixture();const {common,onReady,onMessage}=callbacks(browser);
    const request=deferred<{id:string;checkoutUrl:string}>();common.create=vi.fn(()=>request.promise);
    const pending=preparePaidCheckout(common);
    tab.location.href='https://store.example/';
    request.resolve({id:'checkout-1',checkoutUrl:'https://checkout.shopify.com/c/1'});
    await pending;
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(tab.close).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledOnce();
    expect(onMessage).toHaveBeenCalledWith('Your checkout is ready. Open it using the link below.');
    closePendingCheckoutWindow(tab as unknown as Window);
    expect(tab.close).not.toHaveBeenCalled();
  });
});
