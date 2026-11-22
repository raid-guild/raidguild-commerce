import {randomBytes} from 'node:crypto';
import {tx} from '@/lib/db';
import {dunePassEnabled} from '@/lib/access-entitlements';
import {hash,HttpError} from '@/lib/security';
export const runtime='nodejs';
export async function GET(req:Request){
  const headers=new Headers({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  try{
    const url=new URL(req.url),returnPath=url.searchParams.get('return')||'/';
    if(!['/','/products/dune-relay-pass','/library'].includes(returnPath))throw new HttpError(422,'INVALID_RETURN_PATH');
    if(returnPath==='/products/dune-relay-pass'&&!dunePassEnabled())throw new HttpError(404,'NOT_FOUND');
    const issuer=process.env.PORTAL_ISSUER;
    if(!issuer||new URL(issuer).protocol!=='https:')throw new HttpError(503,'PORTAL_NOT_CONFIGURED');
    const nonce=randomBytes(32).toString('hex');
    tx(sql=>{
      sql.query("DELETE FROM commerce_launch_intents WHERE consumed_at IS NOT NULL OR expires_at<=CURRENT_TIMESTAMP");
      const count=sql.query('SELECT count(*) n FROM commerce_launch_intents').rows[0].n as number;
      if(count>=10000)throw new HttpError(503,'PORTAL_SIGN_IN_BUSY');
      sql.query("INSERT INTO commerce_launch_intents(nonce_hash,return_path,expires_at) VALUES(?1,?2,datetime(CURRENT_TIMESTAMP,'+10 minutes'))",[hash(nonce),returnPath]);
    });
    headers.append('Set-Cookie',`rg_commerce_launch=${nonce}; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=600${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`);
    const next=`/api/modules/commerce/launch?state=${nonce}`;
    headers.set('Location',`${issuer}/login?next=${encodeURIComponent(next)}`);
    return new Response(null,{status:302,headers});
  }catch(e){const code=e instanceof HttpError?e.code:'PORTAL_NOT_CONFIGURED';return Response.json({error:{code}},{status:e instanceof HttpError?e.status:503,headers});}
}
