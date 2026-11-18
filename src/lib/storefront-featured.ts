import { categoryForProduct, type CatalogCategory } from './catalog-category';

type FeatureProduct = {id:string;slug:string;category?:CatalogCategory|null;body:{title:string;type:string}};

/** Curated product IDs take priority. Category alternatives keep the landing page useful while inventory changes. */
export function selectFeatured<T extends FeatureProduct>(products:T[]):{lead:T|null;guide:T|null;glass:T|null} {
  const used=new Set<string>();
  function pick(preferred:(product:T)=>boolean,fallback:(product:T)=>boolean):T|null {
    const found=products.find(product=>!used.has(product.id)&&preferred(product))
      ?? products.find(product=>!used.has(product.id)&&fallback(product)) ?? null;
    if(found)used.add(found.id);
    return found;
  }
  const lead=pick(product=>product.id==='gid://shopify/Product/15469772210308'||product.id==='demo_hoodie',product=>categoryForProduct(product)==='apparel');
  const guide=pick(product=>product.id==='gid://shopify/Product/15469971701892'||product.id==='demo_field-guide',product=>categoryForProduct(product)==='books-zines'&&product.body.type==='physical')
    ?? pick(()=>false,product=>categoryForProduct(product)==='books-zines');
  const glass=pick(product=>product.id==='gid://shopify/Product/15478713417860'||product.id==='demo_pint-glass',product=>categoryForProduct(product)==='drinkware');
  return {lead,guide,glass};
}
