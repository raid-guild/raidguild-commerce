import {z} from 'zod';

const presetSchema=z.object({
  version:z.literal(1),id:z.enum(['raidguild','neutral']),
  brand:z.object({name:z.string().min(1),storeLabel:z.string().min(1),logoUrl:z.string().startsWith('/'),logoAlt:z.string(),footer:z.string(),colors:z.object({signal:z.string().regex(/^#[0-9a-fA-F]{6}$/),deep:z.string().regex(/^#[0-9a-fA-F]{6}$/),field:z.string().regex(/^#[0-9a-fA-F]{6}$/),highlight:z.string().regex(/^#[0-9a-fA-F]{6}$/)})}),
  studio:z.object({headline:z.string(),workspace:z.string(),providers:z.array(z.object({id:z.enum(['printful','contrado','lulu']),name:z.string(),description:z.string(),url:z.url()}))}),
  copy:z.object({homeEyebrow:z.string(),homeHeadline:z.string(),homeEmphasis:z.string(),homeIntro:z.string(),homeNote:z.string(),featuredEyebrow:z.string(),featuredTitle:z.string(),exploreEyebrow:z.string(),exploreTitle:z.string(),outroEyebrow:z.string(),outroText:z.string(),catalogEyebrow:z.string(),catalogTitle:z.string(),catalogIntro:z.string(),catalogSearch:z.string(),bountyEyebrow:z.string(),bountyTitle:z.string(),bountyText:z.string(),bountyLink:z.string(),bountyNote:z.string(),showBounty:z.boolean()})
}).strict();

export type StorePreset=z.infer<typeof presetSchema>;
const studioProviders=[
  {id:'printful',name:'Printful',description:'Apparel and merchandise.',url:'https://www.printful.com/dashboard/'},
  {id:'contrado',name:'Contrado',description:'All-over print products.',url:'https://www.contrado.com/estore/account/manage/mydesigns'},
  {id:'lulu',name:'Lulu Direct',description:'Books, comics, and printed publications.',url:'https://www.lulu.com/direct/dashboard/'},
] as const;
const presets:Record<'raidguild'|'neutral',StorePreset>={
  raidguild:{version:1,id:'raidguild',studio:{headline:'Make something real.',workspace:'Use the provider workspace you were invited to by Odyssy or RaidGuild.',providers:studioProviders.map((provider,index)=>({...provider,description:[ 'Apparel and merch, including the polo and Builder Owned Collective Hoodie.','All-over print, including the logo-pattern onesie.','Books and comics, including the printed Field Guide.' ][index]}))},brand:{name:'RaidGuild',storeLabel:'Store',logoUrl:'/crossed-swords.svg',logoAlt:'RaidGuild crossed swords',footer:'Commerce module prototype · operated by Odyssy LLC',colors:{signal:'#ee3c78',deep:'#0a292b',field:'#b8e0df',highlight:'#d7e34d'}},copy:{homeEyebrow:'RaidGuild / The shop',homeHeadline:'Made by the Guild.',homeEmphasis:'Carried into your world.',homeIntro:'Wear the work. Read the stories. Keep a little piece of the Guild close by.',homeNote:'Physical goods & digital editions',featuredEyebrow:'01 / Curated by the Guild',featuredTitle:'Featured offerings',exploreEyebrow:'02 / Find your corner',exploreTitle:'Explore the collection',outroEyebrow:'Goods with a story',outroText:'Created by members and friends of RaidGuild. Browse every piece, from things to wear to pages worth keeping.',catalogEyebrow:'The full collection / 02',catalogTitle:'Explore all products.',catalogIntro:'Objects, stories and tools from across the Guild.',catalogSearch:'Search the Guild store',bountyEyebrow:'Monthly product bounty',bountyTitle:'Build something for the Guild.',bountyText:'Design merch, make something by hand, or build a digital product? Submit your own design or product for consideration in the monthly bounty contest.',bountyLink:'Submit in Creator Studio',bountyNote:'Sign in through RaidGuild Portal to submit.',showBounty:true}},
  neutral:{version:1,id:'neutral',studio:{headline:'Submit a product.',workspace:'Use the provider workspace designated by your store.',providers:[...studioProviders]},brand:{name:'Commerce',storeLabel:'Store',logoUrl:'/store-mark.svg',logoAlt:'Store mark',footer:'Commerce storefront prototype',colors:{signal:'#447e88',deep:'#192e36',field:'#f5f7f6',highlight:'#9bc4c5'}},copy:{homeEyebrow:'The shop',homeHeadline:'Objects worth sharing.',homeEmphasis:'Made with intention.',homeIntro:'Discover physical goods and digital editions from our collection.',homeNote:'Physical goods & digital editions',featuredEyebrow:'01 / Selected for you',featuredTitle:'Featured products',exploreEyebrow:'02 / Browse',exploreTitle:'Explore the collection',outroEyebrow:'Explore more',outroText:'Browse the full collection of physical and digital products.',catalogEyebrow:'The full collection / 02',catalogTitle:'Explore all products.',catalogIntro:'Browse our physical goods and digital editions.',catalogSearch:'Search products',bountyEyebrow:'',bountyTitle:'',bountyText:'',bountyLink:'',bountyNote:'',showBounty:false}}
};
for(const value of Object.values(presets))presetSchema.parse(value);

export function storePreset():StorePreset{
  const name=process.env.STORE_PRESET||'raidguild';
  if(name!=='raidguild'&&name!=='neutral')throw new Error('STORE_PRESET must be raidguild or neutral');
  return presets[name];
}

/** Neutral starts with no products from the existing RaidGuild merchant account. */
export function publicProductAllowed(productId:string):boolean{
  if(storePreset().id==='raidguild')return true;
  const values=(process.env.STORE_NEUTRAL_PRODUCT_IDS||'').split(',').map(value=>value.trim()).filter(Boolean);
  return values.includes(productId);
}

export const RAIDGUILD_FEATURE_IDS=['gid://shopify/Product/15469772210308','gid://shopify/Product/15469971701892','gid://shopify/Product/15478713417860'] as const;
