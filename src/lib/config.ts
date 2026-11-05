import { HttpError } from './security';
import { assetReady, freeClaimReady, trustedPortalLaunchUrl } from './pricing';
import { adminConfigured } from './shopify-admin';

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

export function publicConfig() {
  const reasons=paidCheckoutReadiness();
  return { mode: appMode(), catalogProvider: catalogProvider(), shopifyConfigured: Boolean(process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN && process.env.SHOPIFY_STORE_DOMAIN), checkoutEnabled: reasons.length===0, checkoutReadiness:reasons, submissionsEnabled: appMode() === 'demo', digitalPocEnabled: appMode() === 'preview' && process.env.ENABLE_DIGITAL_POC === 'true', portalAuthEnabled: appMode() === 'preview' && process.env.ENABLE_DIGITAL_POC === 'true' && process.env.ENABLE_PORTAL_AUTH_IN_PREVIEW === 'true' && Boolean(process.env.PORTAL_ISSUER && process.env.PORTAL_LAUNCH_SECRET), freeClaimReady:freeClaimReady(), portalLaunchUrl:trustedPortalLaunchUrl() };
}

export function paidCheckoutReadiness():string[]{
  const reasons:string[]=[];
  if(appMode()!=='preview'||process.env.ENABLE_DIGITAL_POC!=='true'||process.env.ENABLE_PAID_DIGITAL_CHECKOUT_POC!=='true')reasons.push('PAID_CHECKOUT_FLAG_OFF');
  if(!['shopify_test','live'].includes(process.env.COMMERCE_CHECKOUT_MODE||''))reasons.push('CHECKOUT_MODE_NOT_CONFIGURED');
  if(!adminConfigured())reasons.push('SHOPIFY_ADMIN_NOT_CONFIGURED');
  if(!/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/.test(process.env.FIELD_GUIDE_SHOPIFY_VARIANT_ID||''))reasons.push('FIELD_GUIDE_VARIANT_NOT_CONFIGURED');
  if(!process.env.SHOPIFY_WEBHOOK_SECRET)reasons.push('SHOPIFY_WEBHOOK_NOT_CONFIGURED');
  if(!process.env.SENDGRID_API_KEY||!process.env.COMMERCE_EMAIL_FROM)reasons.push('PURCHASE_EMAIL_NOT_CONFIGURED');
  if(!assetReady())reasons.push('DIGITAL_ASSET_UNAVAILABLE');
  return reasons;
}
