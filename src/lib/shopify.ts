import { HttpError } from './security';

const version = '2026-10';
const productByIdQuery = `query CommerceProduct($id: ID!) {
  node(id: $id) { ... on Product { id handle title description productType featuredImage { url altText }
    variants(first: 100) { edges { node { id title availableForSale price { amount currencyCode } } } }
  } }
}`;
const query = `query CommerceCatalog($first: Int!, $after: String, $handle: String!) {
  products(first: $first, after: $after, query: $handle) {
    pageInfo { hasNextPage endCursor }
    edges { node { id handle title description productType featuredImage { url altText }
      variants(first: 100) { edges { node { id title availableForSale price { amount currencyCode } } } }
    } }
  }
}`;

type Variant = { id: string; title: string; availableForSale: boolean; price: { amount: string; currencyCode: string } };
type Item = { id: string; handle: string; title: string; description: string; productType: string; featuredImage?: { url: string; altText?: string }; variants: { edges: { node: Variant }[] } };
type Connection = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: Item }[] };
export type ShopifyProduct = { id: string; slug: string; revision: number; source: 'shopify'; body: { title: string; description: string; type: 'physical' | 'digital'; priceMinor: number; currency: string; image: string; variants: { id: string; title: string; available: boolean; priceMinor: number; currency: string }[] } };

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

function normalize(item: Item): ShopifyProduct {
  const variants = item.variants?.edges?.map(({ node }) => ({ id: node.id, title: node.title, available: node.availableForSale, priceMinor: minor(node.price.amount), currency: node.price.currencyCode })) || [];
  if (!item.id || !item.handle || !item.title || !variants.length || variants.some(v => !/^[A-Z]{3}$/.test(v.currency))) throw new HttpError(502, 'SHOPIFY_INVALID_RESPONSE');
  const first = variants.find(v => v.available) || variants[0];
  return { id: item.id, slug: item.handle, revision: 1, source: 'shopify', body: { title: item.title, description: item.description || '', type: item.productType.toLowerCase().includes('digital') ? 'digital' : 'physical', priceMinor: first.priceMinor, currency: first.currency, image: item.featuredImage?.url || '', variants } };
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
    return normalize(data.node);
  }
  if (!/^[a-z0-9][a-z0-9-]{0,255}$/i.test(identifier)) throw new HttpError(404, 'NOT_FOUND');
  const result = await page(null, `handle:${identifier}`);
  const found = result.edges.map(({ node }) => normalize(node)).find(item => item.slug === identifier);
  if (!found) throw new HttpError(404, 'NOT_FOUND');
  return found;
}
