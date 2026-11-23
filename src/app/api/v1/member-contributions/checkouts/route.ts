import {NextRequest} from 'next/server';
import {authorizedContributionService,beginContributionCheckout,contributionMode} from '@/lib/member-contributions';
import {HttpError} from '@/lib/security';

export const runtime='nodejs';
export async function POST(request:NextRequest){
  try{
    if(!contributionMode())throw new HttpError(503,'MEMBER_CONTRIBUTION_DISABLED');
    if(!authorizedContributionService(request.headers))throw new HttpError(401,'UNAUTHORIZED');
    const raw=await request.text();if(Buffer.byteLength(raw)>8192)throw new HttpError(413,'REQUEST_TOO_LARGE');
    let body:unknown;try{body=JSON.parse(raw)}catch{throw new HttpError(400,'INVALID_JSON')}
    return Response.json(await beginContributionCheckout(body),{status:201,headers:{'Cache-Control':'no-store'}});
  }catch(error){return Response.json({error:error instanceof HttpError?error.code:'CONTRIBUTION_CHECKOUT_FAILED'},{status:error instanceof HttpError?error.status:500});}
}
