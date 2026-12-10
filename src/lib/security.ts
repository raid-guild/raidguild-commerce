import {identityProvider} from './identity-policy';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { jwtVerify } from 'jose';
import { db, tx, type Sql } from './db';

export const id = (prefix: string) => `${prefix}_${randomUUID()}`;
export const token = () => randomBytes(32).toString('base64url');
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const canonicalHash = (value: unknown) => hash(JSON.stringify(value));
export const cookieName = 'rg_commerce_session';
export const guestCookieName = 'rg_commerce_guest';
export const anonymousCookieName = 'rg_commerce_anonymous';
export type Actor = { key: string; userId?: string; roles: string[]; scopes: string[]; creatorId?: string; kind: 'guest'|'user'|'agent'; portalAuthenticated?: boolean; portalMember?: boolean };
export function assertDemo(): void {
  if (process.env.APP_MODE !== 'demo' || process.env.ENABLE_DEMO_PERSONAS !== 'true') throw new HttpError(404, 'DEMO_DISABLED');
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEMO_PERSONAS === 'true') throw new HttpError(503, 'UNSAFE_DEMO_CONFIGURATION');
}
export function assertConfig(): void {
  if (process.env.NODE_ENV === 'production' && (process.env.APP_MODE === 'demo' || process.env.ENABLE_DEMO_PERSONAS === 'true')) throw new Error('Demo mode cannot run in production');
  if (process.env.APP_MODE !== 'demo' && process.env.APP_MODE !== 'preview') throw new Error('APP_MODE must be demo or preview');
  if (!process.env.APP_ORIGIN || !process.env.SQLITE_PATH) throw new Error('APP_ORIGIN and SQLITE_PATH are required');
}
export class HttpError extends Error { constructor(public status: number, public code: string, message = code) { super(message); } }
export function allowedBrowserOrigins():string[]{
  const canonical=process.env.APP_ORIGIN;
  if(!canonical)throw new HttpError(503,'APP_ORIGIN_NOT_CONFIGURED');
  const aliases=(process.env.COMMERCE_ADDITIONAL_ORIGINS||'').split(',').map(value=>value.trim()).filter(Boolean);
  for(const value of aliases){
    try{const url=new URL(value);if(url.protocol!=='https:'||url.origin!==value||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error()}
    catch{throw new HttpError(503,'INVALID_ADDITIONAL_ORIGIN')}
  }
  return [canonical,...aliases];
}
export function requireOrigin(req: Request): void {
  assertConfig();
  const origin = req.headers.get('origin');
  if (!origin||!allowedBrowserOrigins().includes(origin)) throw new HttpError(403, 'BAD_ORIGIN');
}
function getCookie(req: Request, name: string): string | undefined {
  return req.headers.get('cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length+1);
}
export function guestToken(req: Request): string | undefined { return getCookie(req, guestCookieName); }
export function anonymousToken(req: Request): string | undefined { return getCookie(req, anonymousCookieName); }
export function anonymousCookie(raw: string): string { return `${anonymousCookieName}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`; }
export async function actor(req: Request): Promise<Actor> {
  const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (bearer) {
    const r = db().query('SELECT * FROM agent_credentials WHERE token_hash=?1 AND expires_at>CURRENT_TIMESTAMP AND revoked_at IS NULL', [hash(bearer)]);
    if (!r.rowCount) throw new HttpError(401, 'INVALID_CREDENTIAL');
    const a = r.rows[0];
    return { key:`agent:${a.token_hash}`, userId:a.owner_user_id, roles:[], scopes:a.scopes, creatorId:a.creator_id ?? undefined, kind:'agent' };
  }
  const session = getCookie(req,cookieName);
  if (session) {
    const r = db().query("SELECT s.user_id,s.portal_creator_until,s.portal_authenticated_until,s.portal_member_until,ra.role,ra.source,EXISTS(SELECT 1 FROM external_identities ei WHERE ei.user_id=s.user_id) linked FROM sessions s LEFT JOIN role_assignments ra ON ra.user_id=s.user_id WHERE s.token_hash=?1 AND s.expires_at>CURRENT_TIMESTAMP AND s.revoked_at IS NULL",[hash(session)]);
    if (r.rowCount && (!r.rows[0].linked || identityProvider()==='portal')) { const roles:string[]=r.rows.filter(row=>row.role && (row.role!=='creator'||row.source==='local'||!row.linked)).map(row=>row.role); const fresh=(value:unknown)=>typeof value==='string'&&new Date(value.replace(' ','T')+'Z').getTime()>Date.now(); if(fresh(r.rows[0].portal_creator_until)&&!roles.includes('creator')) roles.push('creator'); return { key:`user:${r.rows[0].user_id}`, userId:r.rows[0].user_id, roles, scopes:[], kind:'user',portalAuthenticated:fresh(r.rows[0].portal_authenticated_until),portalMember:fresh(r.rows[0].portal_member_until) }; }
  }
  const anonymous=anonymousToken(req);
  return { key:anonymous?`guest:${hash(anonymous)}`:'guest:uninitialized', roles:[], scopes:[], kind:'guest' };
}
export function requireUser(a: Actor): string { if (!a.userId || a.kind !== 'user') throw new HttpError(401,'LOGIN_REQUIRED'); return a.userId; }
export function canCreate(a: Actor): boolean { return (a.kind==='user' && a.roles.includes('creator')) || (a.kind==='agent' && !!a.creatorId && a.scopes.includes('submissions:write:own')); }
export function requireManager(a: Actor): string { if (a.kind!=='user' || !a.roles.includes('manager')) throw new HttpError(403,'MANAGER_REQUIRED'); return a.userId!; }
export function requireScope(a: Actor, scope: string): void { if (a.kind!=='agent' || !a.scopes.includes(scope)) throw new HttpError(403,'SCOPE_REQUIRED'); }
export function sessionCookie(raw: string): string { return `${cookieName}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`; }
export function guestCookie(raw: string): string { return `${guestCookieName}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${process.env.APP_ORIGIN?.startsWith('https:')?'; Secure':''}`; }

export function createSession(sql: Sql, userId: string, portalCreator=false, portalAuthenticated=false, portalMember=false): string {
  const raw = token();
  sql.query("INSERT INTO sessions(token_hash,user_id,expires_at,portal_creator_until,portal_authenticated_until,portal_member_until) VALUES(?1,?2,datetime(CURRENT_TIMESTAMP,'+7 days'),CASE WHEN ?3 THEN datetime(CURRENT_TIMESTAMP,'+1 hour') ELSE NULL END,CASE WHEN ?4 THEN datetime(CURRENT_TIMESTAMP,'+1 hour') ELSE NULL END,CASE WHEN ?5 THEN datetime(CURRENT_TIMESTAMP,'+1 hour') ELSE NULL END)",[hash(raw),userId,portalCreator,portalAuthenticated,portalMember]);
  return raw;
}
export async function consumePortalLaunch(raw: string,currentUserId?:string,expectedState?:string): Promise<string> {
  if(identityProvider()!=='portal')throw new HttpError(403,'IDENTITY_PROVIDER_DISABLED');
  const issuer = process.env.PORTAL_ISSUER, secret = process.env.PORTAL_LAUNCH_SECRET, audience = process.env.PORTAL_AUDIENCE || 'commerce';
  if (!issuer || !secret) throw new HttpError(503,'PORTAL_NOT_CONFIGURED');
  let payload: Record<string,unknown>;
  try {
    const verified = await jwtVerify(raw,new TextEncoder().encode(secret), { issuer,audience, algorithms:['HS256'], clockTolerance:0 });
    payload = verified.payload;
  } catch { throw new HttpError(401,'INVALID_LAUNCH'); }
  if (payload.typ!=='portal_module_launch' || payload.moduleSlug!=='commerce' || typeof payload.jti!=='string' || (typeof payload.userID!=='string' && typeof payload.userID!=='number') || payload.sub!==`user:${payload.userID}` || !Array.isArray(payload.scopes) || !payload.scopes.includes('profile:read') || typeof payload.iat!=='number' || typeof payload.exp!=='number' || payload.exp-payload.iat>600 || payload.exp<=payload.iat || payload.iat>Date.now()/1000+30) throw new HttpError(401,'INVALID_LAUNCH');
  const portalId = String(payload.userID);
  if(expectedState!==undefined&&payload.launchState!==expectedState)throw new HttpError(401,'LAUNCH_STATE_MISMATCH');
  const name = typeof payload.name==='string' ? payload.name : 'RaidGuild member';
  return tx(sql => {
    if(expectedState!==undefined){const intent=sql.query("UPDATE commerce_launch_intents SET consumed_at=CURRENT_TIMESTAMP WHERE nonce_hash=?1 AND consumed_at IS NULL AND expires_at>CURRENT_TIMESTAMP RETURNING return_path",[hash(expectedState)]).rows[0];if(!intent)throw new HttpError(401,'LAUNCH_INTENT_EXPIRED');}
    const consumed = sql.query('INSERT INTO consumed_launches(issuer,jti) VALUES(?1,?2) ON CONFLICT DO NOTHING RETURNING jti',[issuer,payload.jti]);
    if (!consumed.rowCount) throw new HttpError(409,'LAUNCH_REPLAYED');
    let identity = sql.query('SELECT user_id FROM external_identities WHERE issuer=?1 AND portal_user_id=?2',[issuer,portalId]);
    let userId: string;
    if (identity.rowCount) userId=identity.rows[0].user_id;
    else {
      userId=id('usr');
      sql.query('INSERT INTO users(id,display_name) VALUES(?1,?2)',[userId,name]);
      sql.query('INSERT INTO external_identities(issuer,portal_user_id,user_id) VALUES(?1,?2,?3)',[issuer,portalId,userId]);
    }
    if(currentUserId&&currentUserId!==userId) throw new HttpError(409,'IDENTITY_SWITCH_REQUIRES_SIGNOUT');
    const allowed = (process.env.PORTAL_CREATOR_ROLES||'creator,member').split(',');
    const portalCreator = Array.isArray(payload.roles) && payload.roles.some(role=>typeof role==='string' && allowed.includes(role));
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id) VALUES(?1,?2,?3,?4)',[id('evt'),`portal:${portalId}`,'portal.launch',userId]);
    const memberRoles=(process.env.PORTAL_MEMBER_ROLES||'member').split(',').map(x=>x.trim()).filter(Boolean);
    const portalMember=Array.isArray(payload.roles)&&payload.roles.some(role=>typeof role==='string'&&memberRoles.includes(role));
    return createSession(sql,userId,portalCreator,true,portalMember);
  });
}
