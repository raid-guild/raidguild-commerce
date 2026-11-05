import { acceptWebhook } from '@/lib/paid-checkout';
import { HttpError } from '@/lib/security';
import { after } from 'next/server';
import { processWebhookInbox, deliverOneReceipt } from '@/lib/paid-checkout';

export const runtime='nodejs';
export async function POST(req:Request){
  try {
    const declared=Number(req.headers.get('content-length')||0);
    if(declared>2_000_000)return Response.json({error:{code:'WEBHOOK_TOO_LARGE'}},{status:413});
    const raw=Buffer.from(await req.arrayBuffer());
    const accepted=acceptWebhook(req.headers,raw);
    after(async()=>{await processWebhookInbox();await deliverOneReceipt();});
    return Response.json(accepted,{status:202,headers:{'Cache-Control':'no-store'}});
  }catch(e){
    if(e instanceof HttpError)return Response.json({error:{code:e.code}},{status:e.status});
    return Response.json({error:{code:'WEBHOOK_FAILED'}},{status:500});
  }
}
