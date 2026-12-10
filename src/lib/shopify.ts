import { Parser } from 'htmlparser2';
import { HttpError } from './security';
import { categoryFromShopifyMetadata, type CatalogCategory } from './catalog-category';

const version = '2026-10';
const fields = `id handle title description descriptionHtml productType featuredImage { url altText width height }
    images(first: 50) { edges { node { url altText width height } } }
    metafields(identifiers: [{namespace: "commerce", key: "category"}, {namespace: "commerce", key: "materials"}, {namespace: "commerce", key: "care"}, {namespace: "commerce", key: "sizing"}, {namespace: "commerce", key: "creator"}, {namespace: "commerce", key: "fulfillment_provider"}, {namespace: "commerce", key: "companion_title"}, {namespace: "commerce", key: "companion_description"}, {namespace: "commerce", key: "companion_url"}]) { namespace key value }
    variants(first: 100) { pageInfo { hasNextPage endCursor } edges { node { id title availableForSale price { amount currencyCode } image { url altText width height } } } }`;
const productByIdQuery = `query CommerceProduct($id: ID!) { node(id: $id) { ... on Product { ${fields} } } }`;
const remainingVariantsQuery = `query CommerceVariants($id: ID!, $after: String!) { node(id: $id) { ... on Product { id variants(first: 100, after: $after) { pageInfo { hasNextPage endCursor } edges { node { id title availableForSale price { amount currencyCode } image { url altText width height } } } } } } }`;
const query = `query CommerceCatalog($first: Int!, $after: String, $handle: String!) {
  products(first: $first, after: $after, query: $handle) {
    pageInfo { hasNextPage endCursor }
    edges { node { ${fields} } }
  }
}`;

type Image = { url: string; altText?: string | null; width?: number | null; height?: number | null };
type Variant = { id: string; title: string; availableForSale: boolean; price: { amount: string; currencyCode: string }; image?: Image | null };
type Metafield = { namespace: string; key: string; value: string } | null;
type VariantConnection = { edges: { node: Variant }[]; pageInfo?: { hasNextPage: boolean; endCursor: string | null } };
type Item = { id: string; handle: string; title: string; description?: string; descriptionHtml?: string; productType?: string; featuredImage?: Image | null; images?: { edges: { node: Image }[] }; metafields?: Metafield[]; variants: VariantConnection };
type Connection = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: Item }[] };
export type CatalogImage = { url: string; alt: string; width?: number; height?: number };
export type ProductDetails = { materials?: string; care?: string; sizing?: string; creator?: string; fulfillmentProvider?: string };
export type ProductCompanion = { title: string; description?: string; url: string };
export type ShopifyProduct = { id: string; slug: string; revision: number; source: 'shopify'; category?: CatalogCategory|null; body: { title: string; description: string; descriptionHtml: string; details: ProductDetails; companion?: ProductCompanion; type: 'physical' | 'digital'; priceMinor: number; currency: string; image: string; images: CatalogImage[]; variantsTruncated: boolean; variants: { id: string; title: string; available: boolean; priceMinor: number; currency: string; image?: CatalogImage }[] } };

function endpoint(): { url: string; token: string } {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  const token = process.env.SHOPIFY_STOREFRONT_PRIVATE_TOKEN;
  if (!domain || !token) throw new HttpError(503, 'SHOPIFY_NOT_CONFIGURED');
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(domain)) throw new HttpError(503, 'SHOPIFY_INVALID_CONFIGURATION');
  if (process.env.SHOPIFY_API_VERSION && process.env.SHOPIFY_API_VERSION !== version) throw new HttpError(503, 'SHOPIFY_INVALID_CONFIGURATION');
  return { url: `https://${domain}/api/${version}/graphql.json`, token };
}

function minor(amount: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
  return Math.round(Number(amount) * 100);
}

const safeTags = new Set(['p','br','strong','b','em','i','ul','ol','li','h2','h3','h4','blockquote','a','table','thead','tbody','tr','th','td']);
const blockedTags = new Set(['script','style','iframe','svg','math','object','template','form','textarea']);
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
/** Only a small editorial HTML subset leaves the server. Dangerous elements and their contents are discarded. */
export function safeProductHtml(input: string): string {
  if (!input) return '';
  let output = '', blocked = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (blocked || blockedTags.has(name)) { blocked++; return; }
      if (!safeTags.has(name)) return;
      if (name === 'a') {
        let href = '';
        try {
          const url = new URL(attrs.href);
          if (['https:','http:','mailto:'].includes(url.protocol)) href = ` href="${escapeHtml(url.toString())}" rel="nofollow noopener noreferrer"`;
        } catch { /* leave link inert */ }
        output += `<a${href}>`;
      } else output += `<${name}>`;
    },
    ontext(value) { if (!blocked) output += escapeHtml(value); },
    onclosetag(name) {
      if (blocked) { blocked--; return; }
      if (safeTags.has(name) && name !== 'br') output += `</${name}>`;
    }
  }, {decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true});
  parser.write(input.slice(0, 100_000)); parser.end();
  return output;
}

function normalizeImage(raw?: Image | null): CatalogImage | undefined {
  if (!raw || typeof raw.url !== 'string') return;
  try {
    const url = new URL(raw.url);
    if (url.protocol !== 'https:') return;
    return {url: url.toString(), alt: typeof raw.altText === 'string' ? raw.altText.slice(0, 300) : '',
      ...(Number.isSafeInteger(raw.width) && (raw.width ?? 0) > 0 ? {width: raw.width!} : {}),
      ...(Number.isSafeInteger(raw.height) && (raw.height ?? 0) > 0 ? {height: raw.height!} : {})};
  } catch { return; }
}

function normalizeCompanion(values: Record<string,string>): ProductCompanion | undefined {
  const title = values.companion_title?.trim().slice(0, 160);
  const description = values.companion_description?.trim().slice(0, 1000);
  const rawUrl = values.companion_url?.trim();
  if (!title || !rawUrl || rawUrl.length > 1000) return;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return;
    return {title, ...(description ? {description} : {}), url: url.toString()};
  } catch { return; }
}

function normalize(item: Item): ShopifyProduct {
  const variants = item.variants?.edges?.map(({ node }) => ({ id: node.id, title: node.title, available: node.availableForSale, priceMinor: minor(node.price.amount), currency: node.price.currencyCode, ...(normalizeImage(node.image) ? {image: normalizeImage(node.image)} : {}) })) || [];
  if (!item.id || !item.handle || !item.title || !variants.length || variants.some(v => !/^[A-Z]{3}$/.test(v.currency))) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
  const first = variants.find(v => v.available) || variants[0];
  const images: CatalogImage[] = [], seen = new Set<string>();
  for (const raw of [item.featuredImage, ...(item.images?.edges?.map(edge => edge.node) || [])]) {
    const image = normalizeImage(raw);
    if (image && !seen.has(image.url)) { images.push(image); seen.add(image.url); }
  }
  const values = Object.fromEntries((item.metafields || []).filter((field): field is NonNullable<Metafield> => !!field && field.namespace === 'commerce' && typeof field.value === 'string').map(field => [field.key, field.value.slice(0, 3000)]));
  const details: ProductDetails = {};
  for (const [key, label] of [['materials','materials'],['care','care'],['sizing','sizing'],['creator','creator'],['fulfillment_provider','fulfillmentProvider']] as const) if (values[key]) details[label] = values[key];
  const companion = normalizeCompanion(values);
  const category=categoryFromShopifyMetadata(values.category,item.productType);
  return { id: item.id, slug: item.handle, revision: 1, source: 'shopify', ...(category ? {category} : {}), body: { title: item.title, description: item.description || '', descriptionHtml: safeProductHtml(item.descriptionHtml || ''), details, ...(companion ? {companion} : {}), type: (item.productType || '').toLowerCase().includes('digital') ? 'digital' : 'physical', priceMinor: first.priceMinor, currency: first.currency, image: images[0]?.url || '', images, variantsTruncated: !!item.variants?.pageInfo?.hasNextPage, variants } };
}

async function withAllVariants(item: Item): Promise<Item> {
  const all = [...(item.variants?.edges || [])];
  let cursor = item.variants?.pageInfo?.endCursor || null;
  let more = !!item.variants?.pageInfo?.hasNextPage;
  for (let pageNumber = 1; more && pageNumber < 10; pageNumber++) {
    if (!cursor) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
    const data = await request<{node?: {id:string; variants?:VariantConnection} | null}>(remainingVariantsQuery,{id:item.id,after:cursor});
    if (data.node?.id !== item.id || !data.node.variants?.edges || !data.node.variants.pageInfo) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
    all.push(...data.node.variants.edges);
    more = data.node.variants.pageInfo.hasNextPage;
    const next = data.node.variants.pageInfo.endCursor;
    if (more && (!next || next === cursor)) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
    cursor = next;
  }
  if (more) throw new HttpError(502, 'SHOPIFY_VARIANTS_TOO_LARGE');
  return {...item,variants:{edges:all,pageInfo:{hasNextPage:false,endCursor:cursor}}};
}

async function request<T>(operation: string, variables: Record<string, unknown>): Promise<T> {
  const { url, token } = endpoint();
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Shopify-Storefront-Private-Token': token }, body: JSON.stringify({ query: operation, variables }), signal: AbortSignal.timeout(8000), cache: 'no-store' });
  } catch { throw new HttpError(503, 'SHOPIFY_UNAVAILABLE'); }
  if (!response.ok) throw new HttpError(503, 'SHOPIFY_UNAVAILABLE');
  let payload: { data?: T; errors?: unknown };
  try { payload = await response.json(); } catch { throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE'); }
  if (payload.errors || !payload.data) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
  return payload.data;
}

async function page(after: string | null, handle = ''): Promise<Connection> {
  const data = await request<{ products?: Connection }>(query, { first: 50, after, handle });
  if (!data.products?.edges || !data.products.pageInfo) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
  return data.products;
}

export async function shopifyCatalog(): Promise<ShopifyProduct[]> {
  const products: ShopifyProduct[] = [];
  let after: string | null = null;
  for (let i = 0; i < 5; i++) {
    const result = await page(after);
    products.push(...result.edges.map(({ node }) => normalize(node)));
    if (!result.pageInfo.hasNextPage) return products;
    if (!result.pageInfo.endCursor || result.pageInfo.endCursor === after) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
    after = result.pageInfo.endCursor;
  }
  throw new HttpError(502, 'SHOPIFY_CATALOG_TOO_LARGE');
}

export async function shopifyProduct(identifier: string): Promise<ShopifyProduct> {
  if (/^gid:\/\/shopify\/Product\/[1-9][0-9]{0,19}$/.test(identifier)) {
    const data = await request<{ node?: Item | null }>(productByIdQuery, { id: identifier });
    if (!data.node?.id || data.node.id !== identifier) throw new HttpError(404, 'NOT_FOUND');
    return normalize(await withAllVariants(data.node));
  }
  if (!/^[a-z0-9][a-z0-9-]{0,255}$/i.test(identifier)) throw new HttpError(404, 'NOT_FOUND');
  const result = await page(null, `handle:${identifier}`);
  const found = result.edges.find(({node}) => node.handle === identifier)?.node;
  if (!found) throw new HttpError(404, 'NOT_FOUND');
  return normalize(await withAllVariants(found));
}
