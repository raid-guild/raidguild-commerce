export type SuggestedQuote={id:string;status:string;reason?:string|null};
export type SuggestedIntent={key:string;quoteId:string|null;quoteRequestKey:string;checkoutRequestKey:string};

/** Keep the quote and checkout key stable when a response is lost and the buyer retries. */
export async function createSuggestedCheckout(input:{
  intent:{current:SuggestedIntent|null};key:string;isCurrent:()=>boolean;newKey:()=>string;
  quote:(requestKey:string)=>Promise<SuggestedQuote>;
  checkout:(quoteId:string,requestKey:string)=>Promise<{id:unknown;checkoutUrl:unknown}>;
}):Promise<{id:unknown;checkoutUrl:unknown;quoteId:string}>{
  let saved=input.intent.current;
  if(!saved||saved.key!==input.key){saved={key:input.key,quoteId:null,quoteRequestKey:input.newKey(),checkoutRequestKey:input.newKey()};input.intent.current=saved}
  if(!saved.quoteId){
    const quote=await input.quote(saved.quoteRequestKey);
    if(!input.isCurrent())throw new Error('CHECKOUT_SUPERSEDED');
    if(quote.status!=='ready_paid'||!quote.id)throw new Error(quote.reason||'Paid checkout is unavailable for this amount.');
    saved.quoteId=quote.id;
  }
  if(!input.isCurrent())throw new Error('CHECKOUT_SUPERSEDED');
  const result=await input.checkout(saved.quoteId,saved.checkoutRequestKey);
  return {...result,quoteId:saved.quoteId};
}
