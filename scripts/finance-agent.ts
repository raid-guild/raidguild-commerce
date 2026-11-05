import { db, tx } from '../src/lib/db';
import { hash, id, token } from '../src/lib/security';

const args = Object.fromEntries(process.argv.slice(2).map((part,index,list)=>part.startsWith('--')?[part.slice(2),list[index+1]]:[]).filter(x=>x.length===2));
const action=args.action,scope=args.scope,portalId=args['portal-user-id'],operator=args.operator,reason=args.reason,name=args.name;
const neededRole:Record<string,string>={'finance:read:odyssy':'finance_preparer','finance:read:guild':'guild_finance','finance:prepare:odyssy':'finance_preparer'};
if(!['create','revoke'].includes(action)||!neededRole[scope]||!portalId||!operator||!name||!reason||reason.length<8||!process.env.PORTAL_ISSUER){
  console.error('Usage: pnpm finance:agent -- --action create|revoke --portal-user-id ID --scope finance:read:odyssy|finance:read:guild|finance:prepare:odyssy --operator NAME --name TOKEN_NAME --reason REFERENCE');
  process.exit(2);
}
const raw=action==='create'?token():null;
const result=tx(sql=>{
  const identity=sql.query('SELECT user_id FROM external_identities WHERE issuer=?1 AND portal_user_id=?2',[process.env.PORTAL_ISSUER,portalId]);
  if(identity.rowCount!==1)throw new Error('Portal identity not linked in Commerce');
  const userId=identity.rows[0].user_id as string;
  if(action==='create'){
    if(!sql.query('SELECT 1 FROM role_assignments WHERE user_id=?1 AND role=?2',[userId,neededRole[scope]]).rowCount)throw new Error('Owner lacks the required finance role');
    sql.query("INSERT INTO agent_credentials(token_hash,name,owner_user_id,scopes,creator_id,expires_at) VALUES(?1,?2,?3,?4,NULL,datetime(CURRENT_TIMESTAMP,'+30 days'))",[hash(raw!),name,userId,[scope]]);
  }else{
    const changed=sql.query('UPDATE agent_credentials SET revoked_at=CURRENT_TIMESTAMP WHERE owner_user_id=?1 AND name=?2 AND scopes=?3 AND revoked_at IS NULL',[userId,name,[scope]]);
    if(!changed.rowCount)throw new Error('No active matching finance agent');
  }
  sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),`operator:${operator}`,`finance.agent.${action}`,userId,{scope,name,reason}]);
  return {action,ownerUserId:userId,scope,expiresInDays:action==='create'?30:null};
});
console.log(JSON.stringify(result));
if(raw)console.log('Store this token securely; shown once:',raw);
db().end();
