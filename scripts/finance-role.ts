import { db, tx } from '../src/lib/db';
import { id } from '../src/lib/security';

const allowed = new Set(['finance_preparer','finance_approver','guild_finance','guild_finance_approver']);
const args = Object.fromEntries(process.argv.slice(2).map((part,index,list)=>part.startsWith('--')?[part.slice(2),list[index+1]]:[]).filter(x=>x.length===2));
const action=args.action, portalId=args['portal-user-id'], role=args.role, operator=args.operator, reason=args.reason;
if(!['grant','revoke'].includes(action)||!portalId||!allowed.has(role)||!operator||!reason||reason.length<8||!process.env.PORTAL_ISSUER){
  console.error('Usage: pnpm finance:role -- --action grant|revoke --portal-user-id ID --role ROLE --operator NAME --reason REFERENCE (PORTAL_ISSUER required)');
  process.exit(2);
}
const issuer=process.env.PORTAL_ISSUER;
const result=tx(sql=>{
  const rows=sql.query('SELECT user_id FROM external_identities WHERE issuer=?1 AND portal_user_id=?2',[issuer,portalId]);
  if(rows.rowCount!==1)throw new Error('Portal identity not linked in Commerce; the user must launch Commerce from Portal first');
  const userId=rows.rows[0].user_id as string;
  if(action==='grant')sql.query("INSERT INTO role_assignments(user_id,role,source) VALUES(?1,?2,'local') ON CONFLICT DO NOTHING",[userId,role]);
  else sql.query('DELETE FROM role_assignments WHERE user_id=?1 AND role=?2 AND source=?3',[userId,role,'local']);
  sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),`operator:${operator}`,`finance.role.${action}`,userId,{role,portalId,reason}]);
  return {action,role,userId};
});
console.log(JSON.stringify(result));
db().end();
