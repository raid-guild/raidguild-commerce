import { db, tx } from '../src/lib/db';
import { id } from '../src/lib/security';

const args=Object.fromEntries(process.argv.slice(2).map((part,index,list)=>part.startsWith('--')?[part.slice(2),list[index+1]]:[]).filter(x=>x.length===2));
const action=args.action, portalId=args['portal-user-id'], operator=args.operator, reason=args.reason;
if(!['grant','revoke'].includes(action)||!portalId||!operator||!reason||reason.length<8||!process.env.PORTAL_ISSUER){
 console.error('Usage: pnpm creator:manager -- --action grant|revoke --portal-user-id ID --operator NAME --reason REFERENCE (PORTAL_ISSUER required)');process.exit(2);
}
const result=tx(sql=>{
 const user=sql.query('SELECT user_id FROM external_identities WHERE issuer=?1 AND portal_user_id=?2',[process.env.PORTAL_ISSUER,portalId]).rows[0];
 if(!user)throw new Error('Portal user must launch Commerce before a local manager grant');
 if(action==='grant')sql.query("INSERT INTO role_assignments(user_id,role,source) VALUES(?1,'manager','local') ON CONFLICT DO NOTHING",[user.user_id]);
 else sql.query("DELETE FROM role_assignments WHERE user_id=?1 AND role='manager' AND source='local'",[user.user_id]);
 sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),`operator:${operator}`,`creator.manager.${action}`,user.user_id,{portalId,reason}]);
 return {action,userId:user.user_id};
});
console.log(JSON.stringify(result));db().end();
