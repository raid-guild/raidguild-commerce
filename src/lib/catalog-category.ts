/** Store editorial categories are explicit; product type alone cannot distinguish a book from a game. */
export const CATALOG_CATEGORIES = [
  {id:'apparel',label:'Apparel'},
  {id:'drinkware',label:'Drinkware'},
  {id:'books-zines',label:'Books & zines'},
  {id:'desk-objects',label:'Desk objects'},
  {id:'games',label:'Games'},
  {id:'apps',label:'Apps'},
] as const;

export type CatalogCategory = typeof CATALOG_CATEGORIES[number]['id'];
export type CategorizedProduct = {id:string;slug:string;category?:CatalogCategory|null};

const categories = new Set<string>(CATALOG_CATEGORIES.map(({id})=>id));
const apparelProductTypes = new Set(['apparel','shirts','t-shirt','t-shirts','tee','hoodie']);

/** Shopify editorial metadata takes precedence over its broad product type. */
export function categoryFromShopifyMetadata(value?:string|null,productType?:string|null):CatalogCategory|null {
  const explicit=value?.trim().toLowerCase();
  if(explicit&&categories.has(explicit))return explicit as CatalogCategory;
  return apparelProductTypes.has(productType?.trim().toLowerCase()||'')?'apparel':null;
}

const byId:Record<string,CatalogCategory> = {
  'gid://shopify/Product/15469758873732':'apparel', // Printful polo
  'gid://shopify/Product/15469772210308':'apparel', // Printful hoodie
  'gid://shopify/Product/15469868089476':'apparel', // Contrado onesie
  'gid://shopify/Product/15478713417860':'drinkware', // Printful pint glass
  'gid://shopify/Product/15469971701892':'books-zines', // Lulu printed Field Guide
  'rg:digital:field-guide-pdf':'books-zines',
  'rg:digital:dune-relay-pass':'games',
  'demo_polo':'apparel',
  'demo_hoodie':'apparel',
  'demo_field-guide':'books-zines',
  'demo_pint-glass':'drinkware',
  'demo_comic':'books-zines',
  'preview_notebook':'books-zines',
  'preview_mug':'drinkware',
  'preview_planner':'desk-objects',
};

const bySlug:Record<string,CatalogCategory> = {
  'rainbow-lounge-frog':'desk-objects',
};

export function categoryForProduct(product:CategorizedProduct):CatalogCategory|null {
  const category=product.category?.trim().toLowerCase();
  return (category&&categories.has(category)?category as CatalogCategory:null) ?? byId[product.id] ?? bySlug[product.slug] ?? null;
}

export function withCategory<T extends CategorizedProduct>(product:T):T&{category:CatalogCategory|null} {
  return {...product,category:categoryForProduct(product)};
}
