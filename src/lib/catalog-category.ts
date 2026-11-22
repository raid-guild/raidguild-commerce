/** Store editorial categories are explicit; product type alone cannot distinguish a book from a game. */
export const CATALOG_CATEGORIES = [
  {id:'apparel',label:'Apparel'},
  {id:'drinkware',label:'Drinkware'},
  {id:'books-zines',label:'Books & zines'},
  {id:'desk-objects',label:'Desk objects'},
  {id:'games',label:'Games'},
] as const;

export type CatalogCategory = typeof CATALOG_CATEGORIES[number]['id'];
export type CategorizedProduct = {id:string;slug:string;category?:CatalogCategory|null};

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
  return product.category ?? byId[product.id] ?? bySlug[product.slug] ?? null;
}

export function withCategory<T extends CategorizedProduct>(product:T):T&{category:CatalogCategory|null} {
  return {...product,category:categoryForProduct(product)};
}
