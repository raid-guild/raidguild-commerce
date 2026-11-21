import {serviceDuneAccess} from '@/lib/access-entitlements';
import {HttpError} from '@/lib/security';
export const runtime='nodejs';
export async function GET(req:Request){
  const url=new URL(req.url);
  try{return Response.json(serviceDuneAccess(req.headers.get('authorization'),url.searchParams.get('issuer'),url.searchParams.get('portalUserId')),{headers:{'Cache-Control':'no-store'}})}
  catch(error){const status=error instanceof HttpError?error.status:500;const code=error instanceof HttpError?error.code:'INTERNAL_ERROR';return Response.json({error:{code,message:code}},{status,headers:{'Cache-Control':'no-store'}})}
}
