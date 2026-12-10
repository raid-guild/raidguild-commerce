import { describe, expect, it } from 'vitest';
import { categoryForProduct, categoryFromShopifyMetadata, withCategory } from '../src/lib/catalog-category';
import { selectFeatured } from '../src/lib/storefront-featured';

const item=(id:string,slug:string,type='physical')=>({id,slug,body:{title:slug,type}});

describe('editorial storefront catalog',()=>{
  it('uses explicit categories for merchandise and both printed and PDF books',()=>{
    expect(categoryForProduct(item('gid://shopify/Product/15469772210308','hoodie'))).toBe('apparel');
    expect(categoryForProduct(item('gid://shopify/Product/15478713417860','pint-glass'))).toBe('drinkware');
    expect(categoryForProduct(item('gid://shopify/Product/15469971701892','field-guide'))).toBe('books-zines');
    expect(categoryForProduct(item('rg:digital:field-guide-pdf','field-guide-pdf','digital'))).toBe('books-zines');
    expect(categoryForProduct(item('gid://shopify/Product/42','rainbow-lounge-frog'))).toBe('desk-objects');
    expect(withCategory(item('gid://shopify/Product/42','new-product')).category).toBeNull();
  });

  it('prefers valid Shopify editorial metadata and recognizes exact apparel types',()=>{
    expect(categoryFromShopifyMetadata('  Drinkware  ','T-SHIRT')).toBe('drinkware');
    expect(categoryFromShopifyMetadata('invalid',' T-SHIRT ')).toBe('apparel');
    expect(categoryFromShopifyMetadata(undefined,'Shirts')).toBe('apparel');
    expect(categoryFromShopifyMetadata(undefined,'Shirts and accessories')).toBeNull();
    expect(categoryForProduct({...item('gid://shopify/Product/15478713417860','glass'),category:'apparel' as const})).toBe('apparel');
  });

  it('prioritizes the actual featured items without repeating a fallback',()=>{
    const hoodie=item('gid://shopify/Product/15469772210308','hoodie');
    const guide=item('gid://shopify/Product/15469971701892','field-guide');
    const glass=item('gid://shopify/Product/15478713417860','pint-glass');
    expect(selectFeatured([glass,guide,hoodie])).toEqual({lead:hoodie,guide,glass});
    const comic=item('demo_comic','comic');
    const pdf=item('rg:digital:field-guide-pdf','field-guide-pdf','digital');
    expect(selectFeatured([pdf,comic])).toEqual({lead:null,guide:comic,glass:null});
    expect(selectFeatured([pdf])).toEqual({lead:null,guide:pdf,glass:null});
  });
});
