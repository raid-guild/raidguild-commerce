import { HttpError } from './security';
import { freeClaimReady, trustedPortalLaunchUrl } from './pricing';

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
  return { mode: appMode(), catalogProvider: catalogProvider(), shopifyConfigured: Boolean(process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN && process.env.SHOPIFY_STORE_DOMAIN), checkoutEnabled: false, submissionsEnabled: appMode() === 'demo', digitalPocEnabled: appMode() === 'preview' && process.env.ENABLE_DIGITAL_POC === 'true', portalAuthEnabled: appMode() === 'preview' && process.env.ENABLE_DIGITAL_POC === 'true' && process.env.ENABLE_PORTAL_AUTH_IN_PREVIEW === 'true' && Boolean(process.env.PORTAL_ISSUER && process.env.PORTAL_LAUNCH_SECRET), freeClaimReady:freeClaimReady(), portalLaunchUrl:trustedPortalLaunchUrl() };
}
