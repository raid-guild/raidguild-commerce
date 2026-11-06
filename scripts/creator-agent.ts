import { db, tx } from '../src/lib/db';
import { hash, id, token } from '../src/lib/security';

const args=Object.fromEntries(process.argv.slice(2).map((part,index,list)=>part.startsWith('--')?[part.slice(2),list[index+1]]:[]).filter(x=>x.length===2));
const action=args.action,portalId=args['portal-user-id'],name=args.name,operator=args.operator,reason=args.reason;
if(!['issue','revoke'].includes(action)||!portalId||!name||!operator||!reason||reason.length<8||!process.env.PORTAL_ISSUER){
 console.error('Usage: pnpm creator:agent -- --action issue|revoke --portal-user-id ID --name UNIQUE_NAME --operator NAME --reason REFERENCE (PORTAL_ISSUER required)');process.exit(2);
}
const raw=action==='issue'?token():null;
const result=tx(sql=>{
 const user=sql.query('SELECT user_id FROM external_identities WHERE issuer=?1 AND portal_user_id=?2',[process.env.PORTAL_ISSUER,portalId]).rows[0];
 if(!user)throw new Error('Portal user must launch Commerce before an agent credential can be issued');
 if(action==='issue'){
  if(sql.query('SELECT 1 FROM agent_credentials WHERE name=?1 AND owner_user_id=?2 AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP',[name,user.user_id]).rowCount)throw new Error('Active credential name already exists for this user');
  sql.query("INSERT INTO agent_credentials(token_hash,name,owner_user_id,scopes,creator_id,expires_at) VALUES(?1,?2,?3,?4,?3,datetime(CURRENT_TIMESTAMP,'+30 days'))",[hash(raw!),name,user.user_id,['submissions:write:own','submissions:submit']]);
 }else{
  const changed=sql.query('UPDATE agent_credentials SET revoked_at=CURRENT_TIMESTAMP WHERE name=?1 AND owner_user_id=?2 AND revoked_at IS NULL',[name,user.user_id]);
  if(!changed.rowCount)throw new Error('No active credential found with that name for this Portal user');
 }
 sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),`operator:${operator}`,`creator.agent.${action}`,user.user_id,{name,portalId,reason}]);
 return {action,userId:user.user_id,name,scopes:action==='issue'?['submissions:write:own','submissions:submit']:[]};
});
console.log(JSON.stringify({...result,...(raw?{token:raw}:{})}));db().end();
