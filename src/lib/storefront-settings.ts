import {z} from 'zod';
import {db,type Sql} from './db';
import {audit} from './domain';
import {type Actor,HttpError,requireManager} from './security';

export const featureSlot=z.object({productId:z.string().min(1).max(200),galleryImageUrl:z.string().url().max(2000).nullable().optional()}).strict();
export const featureUpdate=z.object({expectedRevision:z.number().int().positive(),slots:z.array(featureSlot).max(3)}).strict().superRefine((value,ctx)=>{
  if(new Set(value.slots.map(slot=>slot.productId)).size!==value.slots.length)ctx.addIssue({code:'custom',message:'Duplicate featured products',path:['slots']});
});
export type FeatureSlot=z.infer<typeof featureSlot>;
export type FeatureState={revision:number;initialized:true;slots:FeatureSlot[]};

export function storefrontSettings(sql:Sql=db()):FeatureState{
  const state=sql.query('SELECT revision,initialized FROM storefront_feature_state WHERE id=1').rows[0];
  if(!state)throw new HttpError(503,'STOREFRONT_NOT_INITIALIZED');
  const slots=sql.query('SELECT product_id,gallery_image_url FROM storefront_feature_slots ORDER BY position').rows.map(row=>({productId:row.product_id,galleryImageUrl:row.gallery_image_url as string|null}));
  return {revision:state.revision,initialized:true,slots};
}

export function saveStorefrontSettings(sql:Sql,a:Actor,input:unknown,visibleProducts:{id:string;body:{image?:string;images?:{url:string}[]}}[]):FeatureState{
  requireManager(a);
  const parsed=featureUpdate.safeParse(input);
  if(!parsed.success)throw new HttpError(422,'INVALID_STOREFRONT_SETTINGS');
  const current=storefrontSettings(sql);
  if(current.revision!==parsed.data.expectedRevision)throw new HttpError(409,'STALE_REVISION');
  for(const slot of parsed.data.slots){
    const product=visibleProducts.find(item=>item.id===slot.productId);
    if(!product)throw new HttpError(422,'FEATURE_PRODUCT_NOT_VISIBLE');
    if(slot.galleryImageUrl&&!([product.body.image,...(product.body.images||[]).map(item=>item.url)].includes(slot.galleryImageUrl)))throw new HttpError(422,'FEATURE_IMAGE_NOT_IN_GALLERY');
  }
  sql.query('DELETE FROM storefront_feature_slots');
  for(const [index,slot] of parsed.data.slots.entries())sql.query('INSERT INTO storefront_feature_slots(position,product_id,gallery_image_url) VALUES(?1,?2,?3)',[index+1,slot.productId,slot.galleryImageUrl||null]);
  sql.query('UPDATE storefront_feature_state SET revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=1');
  audit(sql,a,'storefront.features.update','storefront',{revision:current.revision+1,slots:parsed.data.slots.map(slot=>slot.productId)});
  return storefrontSettings(sql);
}
