import { timingSafeEqual } from 'node:crypto';
import {identityProvider} from './identity-policy';
import {db,tx} from './db';
import {type Actor,hash,HttpError,id,requireUser} from './security';

export const DUNE_PASS_ID='rg:digital:dune-relay-pass';
export const DUNE_PASS_SLUG='dune-relay-pass';
export const DUNE_CAPABILITY='dune-relay:campaign-pass';
export type AccessEnvironment='test'|'live';

export function dunePassEnabled(){return process.env.APP_MODE==='preview'&&process.env.DUNE_RELAY_PASS_ENABLED==='true';}
export function duneEnvironment():AccessEnvironment {
  const value=process.env.DUNE_RELAY_PASS_ENVIRONMENT||'test';
  if(value!=='test'&&value!=='live')throw new HttpError(503,'DUNE_ENVIRONMENT_INVALID');
  return value;
}
export function duneSuggestedMinor(){
  const raw=process.env.DUNE_RELAY_PASS_SUGGESTED_MINOR||'500';
  if(!/^\d+$/.test(raw)||Number(raw)>10_000_000||!Number.isSafeInteger(Number(raw)))throw new HttpError(503,'DUNE_SUGGESTED_PRICE_INVALID');
  return Number(raw);
}
export function duneReturnUrl(){
  const value=process.env.DUNE_RELAY_RETURN_URL;
  if(!value)throw new HttpError(503,'DUNE_RETURN_URL_NOT_CONFIGURED');
  try{const url=new URL(value);if(url.protocol!=='https:'&&!(process.env.NODE_ENV!=='production'&&['localhost','127.0.0.1'].includes(url.hostname))||url.username||url.password||url.hash)throw Error();return url.toString();}
  catch{throw new HttpError(503,'DUNE_RETURN_URL_INVALID')}
}
export function duneFreeReady(){if(!dunePassEnabled()||identityProvider()!=='portal'||process.env.ENABLE_PORTAL_AUTH_IN_PREVIEW!=='true'||!process.env.PORTAL_ISSUER||!process.env.PORTAL_LAUNCH_SECRET||!process.env.DUNE_RELAY_ENTITLEMENT_API_KEY||process.env.DUNE_RELAY_ENTITLEMENT_API_KEY.length<32)return false;try{duneReturnUrl();return true}catch{return false}}
export function requirePortalBuyer(a:Actor){const userId=requireUser(a);if(!a.portalAuthenticated)throw new HttpError(401,'PORTAL_LOGIN_REQUIRED');return userId;}
export function activeDuneAccess(userId:string,environment=duneEnvironment()){
  return db().query("SELECT id,created_at FROM commerce_access_grants WHERE user_id=?1 AND product_id=?2 AND capability=?3 AND environment=?4 AND status='active' ORDER BY created_at LIMIT 1",[userId,DUNE_PASS_ID,DUNE_CAPABILITY,environment]).rows[0]||null;
}
export function claimDunePass(a:Actor,quoteId:string){
  if(!dunePassEnabled())throw new HttpError(404,'NOT_FOUND');
  const userId=requirePortalBuyer(a),environment=duneEnvironment();
  return tx(sql=>{
    const quote=sql.query("SELECT * FROM price_quotes WHERE id=?1 AND actor_key=?2 AND user_id=?3 AND product_id=?4 AND status='ready_free' AND final_minor=0 AND expires_at>CURRENT_TIMESTAMP",[quoteId,a.key,userId,DUNE_PASS_ID]).rows[0];
    if(!quote||quote.snapshot?.environment!==environment)throw new HttpError(404,'QUOTE_NOT_FOUND');
    let grant=sql.query("SELECT id,status FROM commerce_access_grants WHERE environment=?1 AND capability=?2 AND source_kind='free_claim' AND source_ref=?3",[environment,DUNE_CAPABILITY,userId]).rows[0];
    if(!grant){const grantId=id('acg');sql.query("INSERT INTO commerce_access_grants(id,user_id,product_id,capability,environment,source_kind,source_ref) VALUES(?1,?2,?3,?4,?5,'free_claim',?6)",[grantId,userId,DUNE_PASS_ID,DUNE_CAPABILITY,environment,userId]);sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id) VALUES(?1,?2,?3,?4)',[id('evt'),a.key,'dune_pass.free_claim',grantId]);grant={id:grantId,status:'active'};}
    return {grantId:grant.id,status:grant.status,returnUrl:duneReturnUrl()};
  });
}
export function dunePassLibrary(a:Actor){if(a.kind!=='user'||!a.userId)return [];const environment=duneEnvironment();return db().query("SELECT id,status,created_at FROM commerce_access_grants WHERE user_id=?1 AND product_id=?2 AND capability=?3 AND environment=?4 ORDER BY created_at DESC",[a.userId,DUNE_PASS_ID,DUNE_CAPABILITY,environment]).rows.map(row=>({id:row.id,productId:DUNE_PASS_ID,title:'Dune Relay — The Continuing Journey',status:row.status,createdAt:row.created_at,openUrl:process.env.DUNE_RELAY_RETURN_URL||null}));}
export function serviceDuneAccess(auth:string|null,issuer:string|null,portalUserId:string|null){
  const secret=process.env.DUNE_RELAY_ENTITLEMENT_API_KEY;
  if(!secret||secret.length<32)throw new HttpError(503,'DUNE_SERVICE_NOT_CONFIGURED');
  const supplied=auth?.startsWith('Bearer ')?auth.slice(7):'';
  const a=Buffer.from(supplied),b=Buffer.from(secret);
  if(a.length!==b.length||!timingSafeEqual(a,b))throw new HttpError(401,'UNAUTHORIZED');
  const configuredIssuer=process.env.PORTAL_ISSUER;
  if(!configuredIssuer||issuer!==configuredIssuer)throw new HttpError(422,'INVALID_ISSUER');
  if(!portalUserId||!/^[1-9][0-9]{0,19}$/.test(portalUserId))throw new HttpError(422,'INVALID_PORTAL_USER_ID');
  const environment=duneEnvironment();
  const identity=db().query('SELECT user_id FROM external_identities WHERE issuer=?1 AND portal_user_id=?2',[issuer,portalUserId]).rows[0];
  const grant=identity?activeDuneAccess(identity.user_id,environment):null;
  return {schemaVersion:1,productId:DUNE_PASS_ID,capability:DUNE_CAPABILITY,issuer,portalUserId,environment,active:!!grant,grantedAt:grant?new Date(grant.created_at.replace(' ','T')+'Z').toISOString():null,checkedAt:new Date().toISOString()};
}
