import { actor, consumePortalLaunch, HttpError, sessionCookie } from '@/lib/security';
import { appMode } from '@/lib/config';
import { portalPocEnabled } from '@/lib/pricing';
export const runtime='nodejs';
export async function GET(req:Request){
  if(appMode()==='preview'&&!portalPocEnabled()) return Response.json({error:{code:'PREVIEW_READ_ONLY',message:'PREVIEW_READ_ONLY'}},{status:403,headers:{'Cache-Control':'no-store'}});
  const raw=new URL(req.url).searchParams.get('token');
  const headers=new Headers({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  if(!raw||raw.length>8192)return Response.redirect(new URL('/portal/auth-error',process.env.APP_ORIGIN),302);
  try { const existing=await actor(req); const session=await consumePortalLaunch(raw,existing.kind==='user'?existing.userId:undefined); headers.set('Set-Cookie',sessionCookie(session)); headers.set('Location',new URL(appMode()==='preview'?'/products/raidguild-field-guide-pdf':'/studio',process.env.APP_ORIGIN).toString()); return new Response(null,{status:302,headers}); }
  catch(e){ headers.set('Location',new URL(`/portal/auth-error?code=${e instanceof HttpError?e.code:'INVALID_LAUNCH'}`,process.env.APP_ORIGIN).toString()); return new Response(null,{status:302,headers}); }
}
