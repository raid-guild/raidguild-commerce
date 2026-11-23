import {collectibleTick} from '../src/lib/collectible-worker';
import { db } from '../src/lib/db';
import { workOnce } from '../src/lib/worker';
import { processWebhookInbox, reconcileOnePending, deliverOneReceipt } from '../src/lib/paid-checkout';
import {deliverOneContributionEvent,reconcileOnePendingContribution} from '../src/lib/member-contributions';
async function run(){
  if(process.env.APP_MODE==='preview'){
    const inbox=await processWebhookInbox();
    const reconcile=await reconcileOnePending();
    const delivered=await deliverOneReceipt();
    const contribution=await reconcileOnePendingContribution();
    const contributionEvent=await deliverOneContributionEvent();
    const minted=await collectibleTick().catch(()=>false);
    return inbox||reconcile||delivered||contribution||contributionEvent||minted;
  }
  return workOnce();
}
if(process.argv.includes('--once')){if(process.env.APP_MODE==='preview')await run();else while(await run());await db().end();}
else { console.log('Commerce worker started'); while(true){const worked=await run();if(!worked)await new Promise(r=>setTimeout(r,5000));} }
