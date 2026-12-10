import {describe,expect,it,vi} from 'vitest';
import {createSuggestedCheckout,type SuggestedIntent} from '../src/app/suggested-checkout';
import {preparePaidCheckout} from '../src/app/checkout-window';

function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done});return {promise,resolve}}

describe('suggested checkout intent',()=>{
  it('reuses the same quote and idempotency key after a lost checkout response',async()=>{
    const intent:{current:SuggestedIntent|null}={current:null};let sequence=0;
    const quote=vi.fn(async()=>({id:'quote-1',status:'ready_paid'}));
    const checkout=vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({id:'checkout-1',checkoutUrl:'https://checkout.example/invoice'});
    const input={intent,key:'cookiejar:$10:buyer@example.com',isCurrent:()=>true,newKey:()=>`key-${++sequence}`,quote,checkout};
    await expect(createSuggestedCheckout(input)).rejects.toThrow('response lost');
    const savedQuoteKey=intent.current?.quoteRequestKey,savedCheckoutKey=intent.current?.checkoutRequestKey;
    expect(intent.current?.quoteId).toBe('quote-1');
    expect(await createSuggestedCheckout(input)).toMatchObject({id:'checkout-1',quoteId:'quote-1'});
    expect(quote).toHaveBeenCalledTimes(1);
    expect(checkout).toHaveBeenCalledTimes(2);
    expect(checkout.mock.calls).toEqual([['quote-1',savedCheckoutKey],['quote-1',savedCheckoutKey]]);
    expect(savedQuoteKey).toBe('key-1');
  });

  it('reserves the popup before quote creation and never creates checkout for a stale result',async()=>{
    const pendingQuote=deferred<{id:string;status:string}>();let current=true;
    const checkout=vi.fn(async()=>({id:'checkout-1',checkoutUrl:'https://checkout.example/invoice'}));
    const tab={closed:false,opener:null,location:{href:'about:blank',replace:vi.fn()},close:vi.fn(),document:{title:'',createElement:vi.fn(()=>({style:{},append:vi.fn()})),createTextNode:vi.fn(()=>({})),body:{replaceChildren:vi.fn()}}};
    const browser={location:{origin:'https://store.example'},open:vi.fn(()=>tab)};
    const onReady=vi.fn(),onRecent=vi.fn();
    const run=preparePaidCheckout({browser:browser as unknown as Window,slug:'cookiejar-supporter-pass',choice:{enabled:false,recipient:'',confirmed:false},
      isCurrent:()=>current,setPending:vi.fn(),onMessage:vi.fn(),friendly:(error:unknown)=>(error as Error).message,
      create:()=>createSuggestedCheckout({intent:{current:null},key:'intent',isCurrent:()=>current,newKey:()=>crypto.randomUUID(),quote:()=>pendingQuote.promise,checkout}),
      saveCollectible:vi.fn(),onRecent,onReady});
    expect(browser.open).toHaveBeenCalledWith('about:blank','_blank');
    expect(checkout).not.toHaveBeenCalled();
    current=false;pendingQuote.resolve({id:'quote-1',status:'ready_paid'});await run;
    expect(checkout).not.toHaveBeenCalled();expect(onReady).not.toHaveBeenCalled();expect(onRecent).not.toHaveBeenCalled();expect(tab.close).toHaveBeenCalledOnce();
  });

  it('does not create a checkout from a blocked quote',async()=>{
    const checkout=vi.fn();
    await expect(createSuggestedCheckout({intent:{current:null},key:'low',isCurrent:()=>true,newKey:()=>crypto.randomUUID(),quote:async()=>({id:'quote-low',status:'below_payment_cost',reason:'PAYMENT_COST_FLOOR'}),checkout})).rejects.toThrow('PAYMENT_COST_FLOOR');
    expect(checkout).not.toHaveBeenCalled();
  });

  it('keeps the same checkout intent when the collectible choice changes before retry',async()=>{
    const intent:{current:SuggestedIntent|null}={current:null};let sequence=0;
    const quote=vi.fn(async()=>({id:'quote-1',status:'ready_paid'}));
    const checkout=vi.fn().mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({id:'checkout-1',checkoutUrl:'https://checkout.example/invoice'});
    const create=()=>createSuggestedCheckout({intent,key:'field-guide:$5:buyer@example.com',isCurrent:()=>true,newKey:()=>`key-${++sequence}`,quote,checkout});
    const tabs: {closed:boolean;opener:null;location:{href:string;replace:ReturnType<typeof vi.fn>};close:ReturnType<typeof vi.fn>;document:{title:string;createElement:ReturnType<typeof vi.fn>;createTextNode:ReturnType<typeof vi.fn>;body:{replaceChildren:ReturnType<typeof vi.fn>}}}[]=[];
    const browser={location:{origin:'https://store.example'},open:vi.fn(()=>{
      const tab={closed:false,opener:null,location:{href:'about:blank',replace:vi.fn()},close:vi.fn(),document:{title:'',createElement:vi.fn(()=>({style:{},append:vi.fn()})),createTextNode:vi.fn(()=>({})),body:{replaceChildren:vi.fn()}}};
      tabs.push(tab);return tab;
    })};
    const common={browser:browser as unknown as Window,slug:'raidguild-field-guide-pdf',isCurrent:()=>true,setPending:vi.fn(),onMessage:vi.fn(),friendly:(error:unknown)=>(error as Error).message,create,onRecent:vi.fn(),onReady:vi.fn()};
    const saveCollectible=vi.fn(async()=>undefined);
    await preparePaidCheckout({...common,choice:{enabled:false,recipient:'',confirmed:false},saveCollectible});
    await preparePaidCheckout({...common,choice:{enabled:true,recipient:'0xabc',confirmed:true},saveCollectible});
    expect(quote).toHaveBeenCalledOnce();
    expect(checkout.mock.calls).toEqual([['quote-1','key-2'],['quote-1','key-2']]);
    expect(common.onReady).toHaveBeenCalledWith(expect.objectContaining({id:'checkout-1',quoteId:'quote-1',collectiblePending:false}));
    expect(saveCollectible).toHaveBeenCalledWith('checkout-1',{enabled:true,recipient:'0xabc',confirmed:true});
    expect(tabs[0].close).toHaveBeenCalledOnce();
    expect(tabs[1].location.replace).toHaveBeenCalledWith('https://checkout.example/invoice');
  });
});
