import { db } from '../src/lib/db';
import { workOnce } from '../src/lib/worker';
if(process.argv.includes('--once')){while(await workOnce());await db().end();}
else { console.log('Commerce worker started'); while(true){const worked=await workOnce();if(!worked)await new Promise(r=>setTimeout(r,1000));} }
