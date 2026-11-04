import { db,tx } from '../src/lib/db';
import { canonicalHash } from '../src/lib/security';
const people=[['demo_creator','Ari, creator','creator'],['demo_other_creator','Morgan, creator','creator'],['demo_manager','Rowan, manager','manager'],['demo_buyer','Taylor, buyer','buyer']];
const products: [string,string,string,'physical'|'digital',number,string,string|null,string|null][]=[
  ['demo_polo','Black RaidGuild polo','A small pink crossed-swords mark on a black polo. Placeholder artwork for workflow testing.','physical',3500,'/crossed-swords.svg','printful:placeholder-polo',null],
  ['demo_comic','RaidGuild comic proof','A sample printed comic concept for a future book printer.','physical',2400,'/comic.svg','printer:placeholder-comic',null],
  ['demo_digital','Guild game access','A demo digital entitlement for a game project.','digital',900,'/digital.svg',null,'game:demo-access']
];
await tx(async sql=>{
  for(const [uid,name,role] of people){await sql.query('INSERT INTO users(id,display_name) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',[uid,name]); if(role!=='buyer')await sql.query('INSERT INTO role_assignments(user_id,role) VALUES($1,$2) ON CONFLICT DO NOTHING',[uid,role]);}
  for(const [pid,title,description,type,price,image,providerRef,capability] of products){
    const body={title,description,type,priceMinor:price,currency:'USD',image,providerRef,capability,rightsConfirmed:true};
    await sql.query("INSERT INTO offerings(id,creator_id,slug,status,current_revision,approved_revision,published_revision) VALUES($1,'demo_creator',$2,'published',1,1,1) ON CONFLICT(id) DO NOTHING",[pid,pid.replace('demo_','')]);
    await sql.query('INSERT INTO offering_revisions(offering_id,revision,body,body_hash) VALUES($1,1,$2,$3) ON CONFLICT DO NOTHING',[pid,JSON.stringify(body),canonicalHash(body)]);
    await sql.query('INSERT INTO publications(offering_id,revision,mock_binding) VALUES($1,1,$2) ON CONFLICT DO NOTHING',[pid,`mock:${pid}:1`]);
  }
});
console.log('Demo fixtures seeded'); await db().end();
