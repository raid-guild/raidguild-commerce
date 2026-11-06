import { HttpError } from './security';

// Preparatory adapter only. No public route calls this until paid-order reconciliation exists.
const mutation=`mutation CommerceDraftOrder($input: DraftOrderInput!) {
  draftOrderCreate(input: $input) {
    draftOrder { id invoiceUrl }
    userErrors { field message }
  }
}`;

export async function createDigitalDraftOrder(variantId:string,priceMinor:number):Promise<{id:string;invoiceUrl:string}>{
  if(process.env.ENABLE_SHOPIFY_DRAFT_ORDER_POC!=='true')throw new HttpError(503,'PAID_CHECKOUT_DISABLED');
  const domain=process.env.SHOPIFY_STORE_DOMAIN,token=process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
  if(!domain||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(domain)||!token)throw new HttpError(503,'SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(!/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/.test(variantId)||!Number.isSafeInteger(priceMinor)||priceMinor<1||priceMinor>10_000_000)throw new HttpError(422,'INVALID_DRAFT_ORDER');
  const input={lineItems:[{variantId,quantity:1,priceOverride:{amount:(priceMinor/100).toFixed(2),currencyCode:'USD'}}],acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false};
  let response:Response;
  try {response=await fetch(`https://${domain}/admin/api/2026-10/graphql.json`,{method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':token},body:JSON.stringify({query:mutation,variables:{input}}),signal:AbortSignal.timeout(8000),cache:'no-store'});}catch{throw new HttpError(503,'SHOPIFY_UNAVAILABLE');}
  if(!response.ok)throw new HttpError(503,'SHOPIFY_UNAVAILABLE');
  let payload:{data?:{draftOrderCreate?:{draftOrder?:{id?:string;invoiceUrl?:string};userErrors?:unknown[]}};errors?:unknown};
  try{payload=await response.json()}catch{throw new HttpError(502,'SHOPIFY_INVALID_RESPONSE')}
  const result=payload.data?.draftOrderCreate;
  if(payload.errors||!result||result.userErrors?.length||!result.draftOrder?.id||!result.draftOrder.invoiceUrl)throw new HttpError(502,'SHOPIFY_DRAFT_ORDER_REJECTED');
  const url=new URL(result.draftOrder.invoiceUrl);
  if(url.protocol!=='https:'||!url.hostname.endsWith('.myshopify.com'))throw new HttpError(502,'SHOPIFY_INVALID_RESPONSE');
  return {id:result.draftOrder.id,invoiceUrl:url.toString()};
}
