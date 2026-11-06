import { db, tx } from '../src/lib/db';
import { canonicalHash } from '../src/lib/security';
import { appMode } from '../src/lib/config';

if (appMode() !== 'preview') throw new Error('Preview seed requires APP_MODE=preview');
const products: [string,string,string,'physical'|'digital',number,string,string|null,string|null][] = [
  ['preview_polo','Black RaidGuild polo','A placeholder concept with a small pink crossed-swords mark.','physical',3500,'/crossed-swords.svg','printful:placeholder-polo',null],
  ['preview_comic','RaidGuild comic proof','A printed comic concept for a future book printer.','physical',2400,'/comic.svg','printer:placeholder-comic',null],
  ['preview_digital','Guild game access','A digital game access concept.','digital',900,'/digital.svg',null,'game:preview-access']
];
await tx(sql => {
  sql.query("INSERT INTO users(id,display_name) VALUES('preview_catalog_owner','Preview catalog') ON CONFLICT(id) DO NOTHING");
  for (const [pid,title,description,type,price,image,providerRef,capability] of products) {
    const body = { title, description, type, priceMinor:price, currency:'USD', image, providerRef, capability, rightsConfirmed:true };
    sql.query("INSERT INTO offerings(id,creator_id,slug,status,current_revision,approved_revision,published_revision) VALUES(?1,'preview_catalog_owner',?2,'published',1,1,1) ON CONFLICT(id) DO NOTHING", [pid,pid.replace('preview_','')]);
    sql.query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES(?1,1,?2,?3) ON CONFLICT DO NOTHING', [pid,JSON.stringify(body),canonicalHash(body)]);
  }
});
console.log('Inert preview catalog seeded');
await db().end();
