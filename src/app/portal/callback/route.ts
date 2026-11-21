import { actor, consumePortalLaunch, HttpError, sessionCookie } from '@/lib/security';
import { appMode } from '@/lib/config';
import { portalPocEnabled } from '@/lib/pricing';
import { creatorEnabled } from '@/lib/creator';
import {dunePassEnabled} from '@/lib/access-entitlements';
import {db} from '@/lib/db';
import {hash} from '@/lib/security';
export const runtime='nodejs';
export async function GET(req:Request){
  if(appMode()==='preview'&&!portalPocEnabled()&&!creatorEnabled()&&!dunePassEnabled()) return Response.json({error:{code:'PREVIEW_READ_ONLY',message:'PREVIEW_READ_ONLY'}},{status:403,headers:{'Cache-Control':'no-store'}});
  const raw=new URL(req.url).searchParams.get('token');
  const headers=new Headers({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  if(!raw||raw.length>8192)return Response.redirect(new URL('/portal/auth-error',process.env.APP_ORIGIN),302);
  try { const nonce=req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('rg_commerce_launch='))?.slice(19);if(!nonce||!/^[a-f0-9]{64}$/.test(nonce))return Response.redirect(new URL('/portal/start',process.env.APP_ORIGIN),302);const intent=db().query("SELECT return_path FROM commerce_launch_intents WHERE nonce_hash=?1 AND consumed_at IS NULL AND expires_at>CURRENT_TIMESTAMP",[hash(nonce)]).rows[0];if(!intent)throw new HttpError(401,'LAUNCH_INTENT_EXPIRED');const existing=await actor(req); const session=await consumePortalLaunch(raw,existing.kind==='user'?existing.userId:undefined,nonce); headers.append('Set-Cookie',sessionCookie(session));headers.append('Set-Cookie',`rg_commerce_launch=; Path=/portal; HttpOnly; SameSite=Lax; Max-Age=0${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`); headers.set('Location',new URL(intent.return_path,process.env.APP_ORIGIN).toString()); return new Response(null,{status:302,headers}); }
  catch(e){ headers.set('Location',new URL(`/portal/auth-error?code=${e instanceof HttpError?e.code:'INVALID_LAUNCH'}`,process.env.APP_ORIGIN).toString()); return new Response(null,{status:302,headers}); }
}
