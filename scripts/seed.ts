import { db,tx } from '../src/lib/db';
import { canonicalHash } from '../src/lib/security';
const people=[['demo_creator','Ari, creator','creator'],['demo_other_creator','Morgan, creator','creator'],['demo_manager','Rowan, manager','manager'],['demo_buyer','Taylor, buyer','buyer']];
const products: [string,string,string,'physical'|'digital',number,string,string|null,string|null][]=[
  ['demo_polo','Black RaidGuild polo','A small pink crossed-swords mark on a black polo. Product photo supplied by the store.','physical',3500,'https://cdn.shopify.com/s/files/1/1039/0827/8404/files/mens-premium-polo-shirt-black-front-6aeb964209f24.jpg?v=1793824335','printful:placeholder-polo',null],
  ['demo_hoodie',"RaidGuild Builder Owned Collective Hoodie","Black Cotton Heritage M2580 pullover with the Builder Owned Collective round-table graphic printed on the back and a small RaidGuild stamp centered on the chest. Cream linework and pink accents trace five Guild roles back to one shared table. 100% cotton face; 65% ring-spun cotton and 35% polyester. Front pouch pocket, matching flat drawstrings, and a three-panel hood. Sizes XS\u20134XL. Printful recommends sizing up for a more relaxed fit.",'physical',7000,"https://cdn.shopify.com/s/files/1/1039/0827/8404/files/unisex-premium-pullover-hoodie-black-back-6afb356f06bde.jpg?v=1794848120",'printful:hoodie',null],
  ['demo_field-guide','RaidGuild Field Guide','Printed RaidGuild Field Guide.','physical',2500,'https://cdn.shopify.com/s/files/1/1039/0827/8404/files/field-guide-01.png?v=1793830319','lulu:field-guide',null],
  ['demo_pint-glass','RaidGuild pink-logo pint glass','Pint glass with a repeating RaidGuild mark.','physical',3000,'https://cdn.shopify.com/s/files/1/1039/0827/8404/files/shaker-pint-glass-_16-oz_-16-oz-front-6af21bcfe0a12.jpg?v=1794251739','printful:pint-glass',null],
  ['demo_comic','RaidGuild comic proof','A sample printed comic concept for a future book printer.','physical',2400,'/comic.svg','printer:placeholder-comic',null],
  ['demo_digital','Guild game access','A demo digital entitlement for a game project.','digital',900,'/digital.svg',null,'game:demo-access']
];
await tx(sql=>{
  for(const [uid,name,role] of people){sql.query('INSERT INTO users(id,display_name) VALUES(?1,?2) ON CONFLICT(id) DO NOTHING',[uid,name]); if(role!=='buyer')sql.query('INSERT INTO role_assignments(user_id,role) VALUES(?1,?2) ON CONFLICT DO NOTHING',[uid,role]);}
  for(const [pid,title,description,type,price,image,providerRef,capability] of products){
    const body={title,description,type,priceMinor:price,currency:'USD',image,providerRef,capability,rightsConfirmed:true,...(pid==='demo_hoodie'?{images:[{"url": "https://cdn.shopify.com/s/files/1/1039/0827/8404/files/unisex-premium-pullover-hoodie-black-back-6afb356f06bde.jpg?v=1794848120", "alt": "Product mockup", "width": 2000, "height": 2000}, {"url": "https://cdn.shopify.com/s/files/1/1039/0827/8404/files/unisex-premium-pullover-hoodie-black-front-6afb356f05718.jpg?v=1794848120", "alt": "Product mockup", "width": 2000, "height": 2000}]}:{})};
    sql.query("INSERT INTO offerings(id,creator_id,slug,status,current_revision,approved_revision,published_revision) VALUES(?1,'demo_creator',?2,'published',1,1,1) ON CONFLICT(id) DO NOTHING",[pid,pid.replace('demo_','')]);
    sql.query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES(?1,1,?2,?3) ON CONFLICT DO NOTHING',[pid,JSON.stringify(body),canonicalHash(body)]);
    sql.query('INSERT INTO publications(offering_id,revision,mock_binding) VALUES(?1,1,?2) ON CONFLICT DO NOTHING',[pid,`mock:${pid}:1`]);
  }
});
console.log('Demo fixtures seeded'); await db().end();
