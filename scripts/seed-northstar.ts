import { db, tx } from '../src/lib/db';
import { canonicalHash } from '../src/lib/security';
import { appMode } from '../src/lib/config';

if (appMode() !== 'preview' || process.env.STORE_PRESET !== 'neutral' || process.env.CATALOG_PROVIDER !== 'local') throw new Error('Northstar seed requires APP_MODE=preview, STORE_PRESET=neutral, and CATALOG_PROVIDER=local');
const products: [string,string,string,'physical'|'digital',number,string,string|null,string|null][] = [
  ['preview_notebook','Grid Notebook','A compact notebook for sketches and daily notes. Display sample only.','physical',1800,'',null,null],
  ['preview_mug','Everyday Mug','A simple ceramic mug for your desk. Display sample only.','physical',2200,'',null,null],
  ['preview_planner','Weekly Planner PDF','A printable weekly layout. Display sample only.','digital',600,'',null,null]
];
await tx(sql => {
  sql.query("INSERT INTO users(id,display_name) VALUES('northstar_catalog_owner','Preview catalog') ON CONFLICT(id) DO NOTHING");
  for (const [pid,title,description,type,price,image,providerRef,capability] of products) {
    const body = { title, description, type, priceMinor:price, currency:'USD', image, providerRef, capability, rightsConfirmed:true };
    sql.query("INSERT INTO offerings(id,creator_id,slug,status,current_revision,approved_revision,published_revision) VALUES(?1,'northstar_catalog_owner',?2,'published',1,1,1) ON CONFLICT(id) DO NOTHING", [pid,pid.replace('preview_','')]);
    sql.query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES(?1,1,?2,?3) ON CONFLICT DO NOTHING', [pid,JSON.stringify(body),canonicalHash(body)]);
  }
});
console.log('Northstar sample catalog seeded');
await db().end();
