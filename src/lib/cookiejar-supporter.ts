import {HttpError} from './security';

export const COOKIEJAR_SUPPORTER_ID='rg:digital:cookiejar-supporter-pass';
export const COOKIEJAR_SUPPORTER_SLUG='cookiejar-supporter-pass';
export const COOKIEJAR_SHOPIFY_PRODUCT_ID='gid://shopify/Product/15591849066628';

export function cookiejarEnabled(){return process.env.APP_MODE==='preview'&&process.env.COOKIEJAR_SUPPORTER_PASS_ENABLED==='true'}
export function cookiejarSuggestedMinor(){
  const raw=process.env.COOKIEJAR_SUPPORTER_PASS_SUGGESTED_MINOR||'500';
  if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<1||Number(raw)>10_000_000)throw new HttpError(503,'COOKIEJAR_SUGGESTED_PRICE_INVALID');
  return Number(raw);
}
export function cookiejarReturnUrl(){
  const raw=process.env.COOKIEJAR_RETURN_URL||'https://cookiejar.raidguild.org/';
  try{const url=new URL(raw);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error();return url.toString()}
  catch{throw new HttpError(503,'COOKIEJAR_RETURN_URL_INVALID')}
}
export function cookiejarVariantId(){
  const id=process.env.COOKIEJAR_SUPPORTER_PASS_SHOPIFY_VARIANT_ID;
  if(!/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/.test(id||''))throw new HttpError(503,'COOKIEJAR_VARIANT_NOT_CONFIGURED');
  return id!;
}
export function cookiejarPaymentMinimumMinor(){
  const bps=Number(process.env.DIGITAL_PAYMENT_FEE_BPS||290),fixed=Number(process.env.DIGITAL_PAYMENT_FEE_FIXED_MINOR||30);
  if(!Number.isSafeInteger(bps)||bps<0||bps>=10000||!Number.isSafeInteger(fixed)||fixed<0)throw new HttpError(503,'COOKIEJAR_PAYMENT_FEE_INVALID');
  return Math.max(50,Math.ceil(fixed*10000/(10000-bps)));
}
export function cookiejarProduct(){
  const suggested=cookiejarSuggestedMinor(),minimum=cookiejarPaymentMinimumMinor();
  return {id:COOKIEJAR_SUPPORTER_ID,slug:COOKIEJAR_SUPPORTER_SLUG,category:'apps' as const,revision:1,source:'local-digital' as const,body:{
    title:'CookieJar Supporter Pass',
    description:'Support CookieJar with a contribution of your choice. This purchase is a receipt of support; it does not unlock features or grant governance rights.',
    type:'digital' as const,priceMinor:suggested,currency:'USD',image:'/cookiejar-supporter.svg',
    pricing:{kind:'suggested' as const,suggestedMinor:suggested,minimumMinor:minimum,freeRequiresPortal:false,freeClaimReady:false},
    companion:{title:'CookieJar',description:'Explore CookieJar after your contribution.',url:cookiejarReturnUrl()},
    deliveryKind:'supporter_receipt' as const,
    variants:[] as {id:string;title:string;available:boolean;priceMinor:number;currency:string}[]
  }};
}
