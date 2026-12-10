import {discountPolicy,identityProvider} from './identity-policy';
import {collectibleEnabled,collectibleReadiness,COLLECTIBLE_DISCLAIMER,COLLECTIBLE_DISCLAIMER_VERSION} from './collectible-config';
import { HttpError } from './security';
import { assetReady, freeClaimReady, trustedPortalLaunchUrl } from './pricing';
import { adminConfigured } from './shopify-admin';
import { creatorEnabled } from './creator';
import {transactionalEmailReady} from './transactional-email';
import {resolvedStorefront} from './store-theme';
import {duneEnvironment,dunePassEnabled,duneReturnUrl,duneFreeReady} from './access-entitlements';
import {cookiejarEnabled,cookiejarReturnUrl,cookiejarVariantId} from './cookiejar-supporter';

export type AppMode = 'demo' | 'preview';
export type CatalogProvider = 'local' | 'shopify';

export function appMode(): AppMode {
  const mode = process.env.APP_MODE;
  if (mode !== 'demo' && mode !== 'preview') throw new Error('APP_MODE must be demo or preview');
  if (process.env.NODE_ENV === 'production' && mode === 'demo') throw new Error('Demo mode cannot run in production');
  return mode;
}

export function catalogProvider(): CatalogProvider {
  const provider = process.env.CATALOG_PROVIDER || 'local';
  if (provider !== 'local' && provider !== 'shopify') throw new Error('CATALOG_PROVIDER must be local or shopify');
  return provider;
}

export function assertPreviewReadOnly(): void {
  if (appMode() === 'preview') throw new HttpError(403, 'PREVIEW_READ_ONLY');
}

export type PhysicalCheckoutMode='shopify_test'|'live';
export function physicalCheckoutMode():PhysicalCheckoutMode|null {const mode=process.env.COMMERCE_CHECKOUT_MODE;return mode==='shopify_test'||mode==='live'?mode:null;}
export function publicConfig() {
  const reasons=paidCheckoutReadiness();
  return { dunePassEnabled:dunePassEnabled(),duneFreeReady:duneFreeReady(),dunePaidReady:dunePaidReadiness().length===0,cookiejarSupporterEnabled:cookiejarEnabled(),cookiejarSupporterReady:cookiejarPaidReadiness().length===0,storefront:resolvedStorefront(),discounts:identityProvider()==='portal'?discountPolicy():{authenticatedBps:0,memberBps:0}, nftReceipts:{enabled:collectibleEnabled(),chainId:11155111,readiness:collectibleReadiness(),disclaimer:COLLECTIBLE_DISCLAIMER,disclaimerVersion:COLLECTIBLE_DISCLAIMER_VERSION}, mode: appMode(), catalogProvider: catalogProvider(), shopifyConfigured: Boolean(process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN && process.env.SHOPIFY_STORE_DOMAIN), checkoutEnabled: reasons.length===0, checkoutReadiness:reasons, physicalCheckoutMode:physicalCheckoutMode(), physicalCheckoutReadiness:physicalCheckoutReadiness(), physicalTestCheckoutReadiness:physicalTestCheckoutReadiness(), submissionsEnabled: appMode() === 'demo' || creatorEnabled(), creatorWorkflowEnabled:creatorEnabled(), digitalPocEnabled: appMode() === 'preview' && process.env.ENABLE_DIGITAL_POC === 'true', portalAuthEnabled: identityProvider()==='portal' && appMode() === 'preview' && (process.env.ENABLE_DIGITAL_POC === 'true'||dunePassEnabled()||creatorEnabled()) && process.env.ENABLE_PORTAL_AUTH_IN_PREVIEW === 'true' && Boolean(process.env.PORTAL_ISSUER && process.env.PORTAL_LAUNCH_SECRET), freeClaimReady:freeClaimReady(), portalLaunchUrl:trustedPortalLaunchUrl() };
}
export function cookiejarPaidReadiness():string[]{
  const reasons:string[]=[];
  if(!cookiejarEnabled())reasons.push('COOKIEJAR_SUPPORTER_DISABLED');
  if(process.env.ENABLE_PAID_DIGITAL_CHECKOUT_POC!=='true')reasons.push('PAID_CHECKOUT_FLAG_OFF');
  if(!['shopify_test','live'].includes(process.env.COMMERCE_CHECKOUT_MODE||''))reasons.push('CHECKOUT_MODE_NOT_CONFIGURED');
  if(!adminConfigured())reasons.push('SHOPIFY_ADMIN_NOT_CONFIGURED');
  try{cookiejarVariantId()}catch{reasons.push('COOKIEJAR_VARIANT_NOT_CONFIGURED')}
  if(!process.env.SHOPIFY_WEBHOOK_SECRET)reasons.push('SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  if(!transactionalEmailReady())reasons.push('PURCHASE_EMAIL_NOT_CONFIGURED');
  try{cookiejarReturnUrl()}catch{reasons.push('COOKIEJAR_RETURN_URL_NOT_CONFIGURED')}
  return reasons;
}

export function paidCheckoutReadiness():string[]{
  const reasons:string[]=[];
  if(appMode()!=='preview'||process.env.ENABLE_DIGITAL_POC!=='true'||process.env.ENABLE_PAID_DIGITAL_CHECKOUT_POC!=='true')reasons.push('PAID_CHECKOUT_FLAG_OFF');
  if(!['shopify_test','live'].includes(process.env.COMMERCE_CHECKOUT_MODE||''))reasons.push('CHECKOUT_MODE_NOT_CONFIGURED');
  if(!adminConfigured())reasons.push('SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(!/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/.test(process.env.FIELD_GUIDE_SHOPIFY_VARIANT_ID||''))reasons.push('FIELD_GUIDE_VARIANT_NOT_CONFIGURED');
  if(!process.env.SHOPIFY_WEBHOOK_SECRET)reasons.push('SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  if(!transactionalEmailReady())reasons.push('PURCHASE_EMAIL_NOT_CONFIGURED');
  if(!assetReady())reasons.push('DIGITAL_ASSET_UNAVAILABLE');
  return reasons;
}
export function dunePaidReadiness():string[]{
  const reasons:string[]=[];
  if(!dunePassEnabled())reasons.push('DUNE_PASS_DISABLED');
  if(!duneFreeReady())reasons.push('DUNE_ACCESS_NOT_CONFIGURED');
  if(process.env.ENABLE_PAID_DIGITAL_CHECKOUT_POC!=='true')reasons.push('PAID_CHECKOUT_FLAG_OFF');
  const mode=process.env.COMMERCE_CHECKOUT_MODE;
  if(mode!==(duneEnvironment()==='live'?'live':'shopify_test'))reasons.push('DUNE_PAYMENT_ENVIRONMENT_MISMATCH');
  if(!adminConfigured())reasons.push('SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(!/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/.test(process.env.DUNE_RELAY_PASS_SHOPIFY_VARIANT_ID||''))reasons.push('DUNE_VARIANT_NOT_CONFIGURED');
  if(!process.env.SHOPIFY_WEBHOOK_SECRET)reasons.push('SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  if(!transactionalEmailReady())reasons.push('PURCHASE_EMAIL_NOT_CONFIGURED');
  try{duneReturnUrl()}catch{reasons.push('DUNE_RETURN_URL_NOT_CONFIGURED')}
  return reasons;
}

const physicalProducts:Record<string,string>={
  'gid://shopify/Product/15469758873732':'Printful polo',
  'gid://shopify/Product/15478713417860':'Printful pint glass',
  'gid://shopify/Product/15478801793156':'Dekan self-fulfilled',
  'gid://shopify/Product/15469772210308':'Printful hoodie',
  'gid://shopify/Product/15469868089476':'Contrado onesie',
  'gid://shopify/Product/15469971701892':'Lulu guide',
};
export function physicalTestEvidence(productId:string):{provider:string;holdReference:string;shippingReference:string|null}|null{
  if(!physicalProducts[productId])return null;
  let rows:unknown;
  try{rows=JSON.parse(process.env.PHYSICAL_TEST_PRODUCT_EVIDENCE||'{}')}catch{return null}
  if(!rows||typeof rows!=='object'||Array.isArray(rows))return null;
  const value=(rows as Record<string,any>)[productId];
  if(!value||value.provider!==physicalProducts[productId]||typeof value.holdReference!=='string'||!value.holdReference.trim())return null;
  return {provider:value.provider,holdReference:value.holdReference.trim(),shippingReference:typeof value.shippingReference==='string'&&value.shippingReference.trim()?value.shippingReference.trim():null};
}
export function physicalTestCheckoutReadiness(productId?:string):string[]{
  const reasons:string[]=[];
  if(appMode()!=='preview'||process.env.ENABLE_PHYSICAL_TEST_CHECKOUT!=='true')reasons.push('PHYSICAL_TEST_CHECKOUT_FLAG_OFF');
  if(process.env.COMMERCE_CHECKOUT_MODE!=='shopify_test')reasons.push('PHYSICAL_TEST_MODE_REQUIRED');
  if(catalogProvider()!=='shopify'||!process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN)reasons.push('SHOPIFY_CATALOG_NOT_CONFIGURED');
  if(!adminConfigured())reasons.push('SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(!process.env.SHOPIFY_WEBHOOK_SECRET)reasons.push('SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  if(productId&&!physicalProducts[productId])reasons.push('PHYSICAL_PRODUCT_NOT_ALLOWED');
  if(productId&&!physicalTestEvidence(productId))reasons.push('PROVIDER_HOLD_UNVERIFIED');
  return reasons;
}
export function physicalLiveEvidence(productId:string):{provider:string;shippingReference:string}|null{
  let rows:unknown;try{rows=JSON.parse(process.env.PHYSICAL_LIVE_PRODUCT_EVIDENCE||'{}')}catch{return null}
  if(!rows||typeof rows!=='object'||Array.isArray(rows))return null;
  const value=(rows as Record<string,unknown>)[productId] as Record<string,unknown>|undefined;
  if(!value||typeof value.provider!=='string'||!value.provider.trim()||typeof value.shippingReference!=='string'||!value.shippingReference.trim())return null;
  return {provider:value.provider.trim(),shippingReference:value.shippingReference.trim()};
}
export function physicalCheckoutEvidence(productId:string,mode:PhysicalCheckoutMode){return mode==='shopify_test'?physicalTestEvidence(productId):physicalLiveEvidence(productId)}
export function physicalCheckoutReadiness(productId?:string,mode=physicalCheckoutMode()):string[]{
  if(mode==='shopify_test')return physicalTestCheckoutReadiness(productId);
  const reasons:string[]=[];
  if(mode!=='live')reasons.push('PHYSICAL_CHECKOUT_MODE_REQUIRED');
  if(appMode()!=='preview'||process.env.ENABLE_PHYSICAL_LIVE_CHECKOUT!=='true')reasons.push('PHYSICAL_LIVE_CHECKOUT_FLAG_OFF');
  if(catalogProvider()!=='shopify'||!process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN)reasons.push('SHOPIFY_CATALOG_NOT_CONFIGURED');
  if(!adminConfigured())reasons.push('SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(!process.env.SHOPIFY_WEBHOOK_SECRET)reasons.push('SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  if(productId&&!physicalLiveEvidence(productId))reasons.push('LIVE_SHIPPING_ROUTE_UNVERIFIED');
  return reasons;
}
