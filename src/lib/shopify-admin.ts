import { HttpError } from './security';

const version='2026-10';
const variantPattern=/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/;
const draftPattern=/^gid:\/\/shopify\/DraftOrder\/[1-9][0-9]{0,19}$/;
let cached:{value:string;expires:number}|undefined;

function domain():string {
  const value=process.env.SHOPIFY_STORE_DOMAIN;
  if(!value||!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(value))throw new HttpError(503,'SHOPIFY_ADMIN_NOT_CONFIGURED');
  return value.toLowerCase();
}
export function adminConfigured():boolean {
  try {domain();return Boolean(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN||(process.env.SHOPIFY_ADMIN_CLIENT_ID&&process.env.SHOPIFY_ADMIN_CLIENT_SECRET));}catch{return false;}
}
async function accessToken():Promise<string>{
  if(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN)return process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
  const clientId=process.env.SHOPIFY_ADMIN_CLIENT_ID,secret=process.env.SHOPIFY_ADMIN_CLIENT_SECRET;
  if(!clientId||!secret)throw new HttpError(503,'SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(cached&&cached.expires>Date.now()+60_000)return cached.value;
  let res:Response;
  try{res=await fetch(`https://${domain()}/admin/oauth/access_token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:secret,grant_type:'client_credentials'}),cache:'no-store',signal:AbortSignal.timeout(8000)});}catch{throw new HttpError(503,'SHOPIFY_ADMIN_UNAVAILABLE');}
  if(!res.ok)throw new HttpError(503,'SHOPIFY_ADMIN_AUTH_FAILED');
  const data=await res.json() as {access_token?:unknown;expires_in?:unknown};
  if(typeof data.access_token!=='string'||typeof data.expires_in!=='number'||data.expires_in<60)throw new HttpError(503,'SHOPIFY_ADMIN_AUTH_FAILED');
  cached={value:data.access_token,expires:Date.now()+data.expires_in*1000};
  return cached.value;
}
export async function adminGraphql<T>(query:string,variables:Record<string,unknown>):Promise<T>{
  const shop=domain();
  for(let attempt=0;attempt<2;attempt++){
    const token=await accessToken();
    let res:Response;
    try{res=await fetch(`https://${shop}/admin/api/${version}/graphql.json`,{method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':token},body:JSON.stringify({query,variables}),cache:'no-store',signal:AbortSignal.timeout(10000)});}catch{throw new HttpError(503,'SHOPIFY_ADMIN_UNAVAILABLE');}
    if(res.status===401&&cached&&attempt===0){cached=undefined;continue;}
    if(!res.ok)throw new HttpError(503,'SHOPIFY_ADMIN_UNAVAILABLE');
    const payload=await res.json() as {data?:T;errors?:unknown};
    if(payload.errors||!payload.data)throw new HttpError(502,'SHOPIFY_ADMIN_INVALID_RESPONSE');
    return payload.data;
  }
  throw new HttpError(503,'SHOPIFY_ADMIN_AUTH_FAILED');
}

const createMutation=`mutation CommerceDraft($input: DraftOrderInput!) {
 draftOrderCreate(input:$input) { draftOrder { id invoiceUrl } userErrors { field message } }
}`;
const variantQuery=`query CommerceVariant($id: ID!) {
 node(id:$id) { ... on ProductVariant { id price inventoryItem { requiresShipping } product { id status } } }
}`;
export async function verifyDigitalVariant(variantId:string):Promise<void>{
  if(!variantPattern.test(variantId))throw new HttpError(422,'INVALID_VARIANT_ID');
  const result=await adminGraphql<{node:{id?:string;inventoryItem?:{requiresShipping?:boolean}}|null}>(variantQuery,{id:variantId});
  if(result.node?.id!==variantId||result.node.inventoryItem?.requiresShipping!==false)throw new HttpError(409,'DIGITAL_VARIANT_NOT_VERIFIED');
}
export async function verifyCookiejarVariant(variantId:string,productId:string):Promise<void>{
  if(!variantPattern.test(variantId))throw new HttpError(422,'INVALID_VARIANT_ID');
  const result=await adminGraphql<{node:{id?:string;inventoryItem?:{requiresShipping?:boolean};product?:{id?:string;status?:string}}|null}>(variantQuery,{id:variantId});
  if(result.node?.id!==variantId||result.node.inventoryItem?.requiresShipping!==false||result.node.product?.id!==productId||result.node.product.status!=='ACTIVE')throw new HttpError(409,'COOKIEJAR_VARIANT_NOT_VERIFIED');
}
export async function verifyContributionVariant(variantId:string,productId:string,amountMinor:number):Promise<void>{
  if(!variantPattern.test(variantId)||!/^gid:\/\/shopify\/Product\/[1-9][0-9]{0,19}$/.test(productId))throw new HttpError(422,'INVALID_CONTRIBUTION_PRODUCT');
  const result=await adminGraphql<{node:{id?:string;price?:string;inventoryItem?:{requiresShipping?:boolean};product?:{id?:string;status?:string}}|null}>(variantQuery,{id:variantId});
  const item=result.node,price=item?.price;
  if(item?.id!==variantId||item.inventoryItem?.requiresShipping!==false||item.product?.id!==productId||item.product.status!=='ACTIVE'||!price||!/^[0-9]+(\.[0-9]{1,2})?$/.test(price)||Math.round(Number(price)*100)!==amountMinor)throw new HttpError(409,'CONTRIBUTION_VARIANT_NOT_VERIFIED');
}
export async function verifyPhysicalVariant(variantId:string,productId:string,amountMinor:number):Promise<void>{
  if(!variantPattern.test(variantId))throw new HttpError(422,'INVALID_VARIANT_ID');
  const result=await adminGraphql<{node:{id?:string;price?:string;inventoryItem?:{requiresShipping?:boolean};product?:{id?:string;status?:string}}|null}>(variantQuery,{id:variantId});
  const price=result.node?.price;
  if(result.node?.id!==variantId||result.node.inventoryItem?.requiresShipping!==true||result.node.product?.id!==productId||result.node.product.status!=='ACTIVE'||!price||!/^[0-9]+(\.[0-9]{1,2})?$/.test(price)||Math.round(Number(price)*100)!==amountMinor)throw new HttpError(409,'PHYSICAL_VARIANT_NOT_VERIFIED');
}
export async function createPaidDraft(input:{checkoutId:string;variantId:string;amountMinor:number;email:string;physical?:boolean;baseMinor?:number;discountMinor?:number}):Promise<{id:string;invoiceUrl:string}>{
  if(!variantPattern.test(input.variantId)||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<1||input.amountMinor>10_000_000)throw new HttpError(422,'INVALID_CHECKOUT');
  const discount=input.physical?(input.discountMinor??0):0;
  if(input.physical&&(!Number.isSafeInteger(input.baseMinor)||input.baseMinor!<input.amountMinor||!Number.isSafeInteger(discount)||discount<0||input.baseMinor!-discount!==input.amountMinor))throw new HttpError(422,'INVALID_DISCOUNT');
  const result=await adminGraphql<{draftOrderCreate?:{draftOrder?:{id?:string;invoiceUrl?:string};userErrors?:unknown[]}}>(createMutation,{input:{lineItems:[{variantId:input.variantId,quantity:1,...(input.physical?(discount?{appliedDiscount:{valueType:'FIXED_AMOUNT',value:discount/100,title:'RaidGuild Portal price'}}:{}):{priceOverride:{amount:(input.amountMinor/100).toFixed(2),currencyCode:'USD'}})}],email:input.email,customAttributes:[{key:'rg_commerce_checkout_id',value:input.checkoutId}],note:`RaidGuild Commerce checkout ${input.checkoutId}`,acceptAutomaticDiscounts:false,allowDiscountCodesInCheckout:false}});
  const draft=result.draftOrderCreate?.draftOrder;
  if(result.draftOrderCreate?.userErrors?.length||!draft?.id||!draft.invoiceUrl||!draftPattern.test(draft.id))throw new HttpError(502,'SHOPIFY_DRAFT_ORDER_REJECTED');
  let url:URL;
  try{url=new URL(draft.invoiceUrl)}catch{throw new HttpError(502,'SHOPIFY_ADMIN_INVALID_RESPONSE')}
  if(url.protocol!=='https:'||!(url.hostname===domain()||url.hostname.endsWith('.myshopify.com')))throw new HttpError(502,'SHOPIFY_ADMIN_INVALID_RESPONSE');
  return {id:draft.id,invoiceUrl:url.toString()};
}

const statusQuery=`query CommerceDraftStatus($id: ID!) {
 draftOrder(id:$id) { id status order { id test displayFinancialStatus email cancelledAt displayFulfillmentStatus fulfillments(first:20) { id status trackingInfo { number url } } subtotalPriceSet { shopMoney { amount currencyCode } } totalReceivedSet { shopMoney { amount currencyCode } } totalRefundedSet { shopMoney { amount currencyCode } } totalTaxSet { shopMoney { amount currencyCode } } totalShippingPriceSet { shopMoney { amount currencyCode } } totalDiscountsSet { shopMoney { amount currencyCode } } totalPriceSet { shopMoney { amount currencyCode } } currentTotalTaxSet { shopMoney { amount currencyCode } } lineItems(first:2) { nodes { id quantity requiresShipping variant { id } originalTotalSet { shopMoney { amount currencyCode } } discountedTotalSet(withCodeDiscounts:true) { shopMoney { amount currencyCode } } totalDiscountSet { shopMoney { amount currencyCode } } } } refunds { id refundLineItems(first:20) { nodes { id quantity lineItem { id } subtotalSet { shopMoney { amount currencyCode } } totalTaxSet { shopMoney { amount currencyCode } } } pageInfo { hasNextPage } } refundShippingLines(first:20) { nodes { id subtotalAmountSet { shopMoney { amount currencyCode } } taxAmountSet { shopMoney { amount currencyCode } } } pageInfo { hasNextPage } } orderAdjustments(first:20) { nodes { id amountSet { shopMoney { amount currencyCode } } } pageInfo { hasNextPage } } transactions(first:20) { nodes { id kind status gateway manualPaymentGateway test processedAt createdAt amountSet { shopMoney { amount currencyCode } } } pageInfo { hasNextPage } } } transactionsCount { count } transactions(first:20) { id kind status gateway manualPaymentGateway test processedAt createdAt paymentDetails { __typename } parentTransaction { kind status gateway manualPaymentGateway test paymentDetails { __typename } } amountSet { shopMoney { amount currencyCode } } } } }
}`;
type MoneyBag={shopMoney:{amount:string;currencyCode:string}};
type Connection<T>={nodes:T[];pageInfo:{hasNextPage:boolean}};
type OrderTransaction={id:string;kind:string;status:string;gateway:string;manualPaymentGateway:boolean;test:boolean;processedAt:string|null;createdAt:string;paymentDetails?:{__typename:string}|null;parentTransaction?:{kind:string;status:string;gateway:string;manualPaymentGateway:boolean;test:boolean;paymentDetails?:{__typename:string}|null}|null;amountSet:{shopMoney:{amount:string;currencyCode:string}}};
export type DraftStatus={id:string;status:string;order?:{id:string;test:boolean;displayFinancialStatus:string|null;email:string|null;cancelledAt?:string|null;displayFulfillmentStatus?:string|null;fulfillments?:{id:string;status:string;trackingInfo?:{number:string|null;url:string|null}[]}[];refunds?:{id:string;refundLineItems:Connection<{id:string;quantity:number;lineItem:{id:string}|null;subtotalSet:MoneyBag;totalTaxSet:MoneyBag}>;refundShippingLines:Connection<{id:string;subtotalAmountSet:MoneyBag;taxAmountSet:MoneyBag}>;orderAdjustments:Connection<{id:string;amountSet:MoneyBag}>;transactions:Connection<OrderTransaction>}[];subtotalPriceSet?:{shopMoney:{amount:string;currencyCode:string}};totalReceivedSet:{shopMoney:{amount:string;currencyCode:string}};totalRefundedSet:{shopMoney:{amount:string;currencyCode:string}};totalTaxSet:{shopMoney:{amount:string;currencyCode:string}};totalShippingPriceSet?:{shopMoney:{amount:string;currencyCode:string}};totalDiscountsSet?:{shopMoney:{amount:string;currencyCode:string}};totalPriceSet?:{shopMoney:{amount:string;currencyCode:string}};currentTotalTaxSet:{shopMoney:{amount:string;currencyCode:string}};lineItems?:{nodes:{id?:string;quantity:number;requiresShipping:boolean;variant:{id:string}|null;originalTotalSet:{shopMoney:{amount:string;currencyCode:string}};discountedTotalSet?:{shopMoney:{amount:string;currencyCode:string}};totalDiscountSet?:{shopMoney:{amount:string;currencyCode:string}}}[]};transactionsCount?:{count:number};transactions:OrderTransaction[]}|null};
export async function readDraftStatus(draftId:string):Promise<DraftStatus>{
  if(!draftPattern.test(draftId))throw new HttpError(422,'INVALID_DRAFT_ID');
  const result=await adminGraphql<{draftOrder:DraftStatus|null}>(statusQuery,{id:draftId});
  if(!result.draftOrder||result.draftOrder.id!==draftId)throw new HttpError(502,'SHOPIFY_DRAFT_NOT_FOUND');
  return result.draftOrder;
}
const recoveryQuery=`query CommerceDraftRecovery($id: ID!) {
 draftOrder(id:$id) { id status email invoiceUrl order { id } customAttributes { key value } acceptAutomaticDiscounts allowDiscountCodesInCheckout lineItems(first:2) { nodes { quantity requiresShipping variant { id } priceOverride { amount currencyCode } originalTotalSet { shopMoney { amount currencyCode } } discountedTotalSet { shopMoney { amount currencyCode } } totalDiscountSet { shopMoney { amount currencyCode } } appliedDiscount { valueType value title } } } }
}`;
export async function verifyRecoverableDraft(draftId:string,expected:{checkoutId:string;email:string;variantId:string;amountMinor:number;physical?:boolean;baseMinor?:number;discountMinor?:number;strictNoDiscount?:boolean}):Promise<{status:'OPEN'|'COMPLETED';invoiceUrl:string|null}>{
  if(!draftPattern.test(draftId))throw new HttpError(422,'INVALID_DRAFT_ID');
  const result=await adminGraphql<{draftOrder:{id:string;status:string;email:string|null;invoiceUrl:string|null;order:{id:string}|null;customAttributes:{key:string;value:string|null}[];acceptAutomaticDiscounts?:boolean;allowDiscountCodesInCheckout?:boolean;lineItems:{nodes:{quantity:number;requiresShipping:boolean;variant:{id:string}|null;priceOverride:{amount:string;currencyCode:string}|null;originalTotalSet:{shopMoney:{amount:string;currencyCode:string}};discountedTotalSet?:{shopMoney:{amount:string;currencyCode:string}};totalDiscountSet?:{shopMoney:{amount:string;currencyCode:string}};appliedDiscount?:{valueType:string;value:number;title:string}|null}[]}}|null}>(recoveryQuery,{id:draftId});
  const draft=result.draftOrder,lines=draft?.lineItems?.nodes;
  const line=lines?.[0];const price=line?.priceOverride||line?.originalTotalSet?.shopMoney;
  const discount=expected.physical?(expected.discountMinor??0):0;
  if(!draft||draft.id!==draftId||!['OPEN','COMPLETED'].includes(draft.status)||draft.email?.toLowerCase()!==expected.email.toLowerCase()||draft.customAttributes?.filter(x=>x.key==='rg_commerce_checkout_id'&&x.value===expected.checkoutId).length!==1||lines?.length!==1||line?.variant?.id!==expected.variantId||line.quantity!==1||line.requiresShipping!==!!expected.physical||(expected.physical&&line.priceOverride!==null)||price?.currencyCode!=='USD'||Math.round(Number(price?.amount)*100)!==(expected.physical?(expected.baseMinor??expected.amountMinor):expected.amountMinor))throw new HttpError(409,'DRAFT_RECOVERY_MISMATCH');
  if(expected.physical&&(draft.acceptAutomaticDiscounts!==false||draft.allowDiscountCodesInCheckout!==false||Math.round(Number(line.discountedTotalSet?.shopMoney?.amount)*100)!==expected.amountMinor||Math.round(Number(line.totalDiscountSet?.shopMoney?.amount)*100)!==discount||Boolean(line.appliedDiscount)!==Boolean(discount)||discount>0&&(line.appliedDiscount?.valueType!=='FIXED_AMOUNT'||Math.round(Number(line.appliedDiscount.value)*100)!==discount)))throw new HttpError(409,'DRAFT_RECOVERY_MISMATCH');
  if(expected.strictNoDiscount&&(draft.acceptAutomaticDiscounts!==false||draft.allowDiscountCodesInCheckout!==false||Boolean(line.appliedDiscount)||Math.round(Number(line.totalDiscountSet?.shopMoney?.amount)*100)!==0||Math.round(Number(line.discountedTotalSet?.shopMoney?.amount)*100)!==expected.amountMinor))throw new HttpError(409,'DRAFT_DISCOUNT_MISMATCH');
  if(draft.status==='COMPLETED'){
    if(!/^gid:\/\/shopify\/Order\/[1-9][0-9]{0,19}$/.test(draft.order?.id||''))throw new HttpError(409,'DRAFT_RECOVERY_MISMATCH');
    return {status:'COMPLETED',invoiceUrl:null};
  }
  let url:URL;try{url=new URL(draft.invoiceUrl||'')}catch{throw new HttpError(409,'DRAFT_RECOVERY_MISMATCH')}
  if(url.protocol!=='https:'||!(url.hostname===domain()||url.hostname.endsWith('.myshopify.com')))throw new HttpError(409,'DRAFT_RECOVERY_MISMATCH');
  return {status:'OPEN',invoiceUrl:url.toString()};
}
export function shopDomain():string{return domain()}
