import { readFileSync } from 'node:fs';
import { db, tx } from '../src/lib/db';
import { hash, id } from '../src/lib/security';

const args=Object.fromEntries(process.argv.slice(2).map((part,index,list)=>part.startsWith('--')?[part.slice(2),list[index+1]]:[]).filter(x=>x.length===2));
const action=args.action, version=args.version, title=args.title, file=args.file, approvalRef=args['approval-ref'], operator=args.operator;
if(!['draft','activate'].includes(action)||!version||!title||!file||!operator||action==='activate'&&!approvalRef){
 console.error('Usage: pnpm creator:agreement -- --action draft|activate --version VERSION --title TITLE --file /absolute/terms.txt --operator NAME [--approval-ref REFERENCE]');
 process.exit(2);
}
const terms=readFileSync(file,'utf8').trim();
if(terms.length<200||terms.length>100_000||!version.match(/^[a-zA-Z0-9._-]{1,80}$/)||!title.trim()||title.length>160||approvalRef&&approvalRef.length<8)throw new Error('Invalid agreement text, version, title, or approval reference');
const termsHash=hash(terms);
const result=tx(sql=>{
 const old=sql.query('SELECT * FROM creator_agreement_versions WHERE version=?1',[version]).rows[0];
 if(old&&(old.terms_hash!==termsHash||old.title!==title))throw new Error('Agreement versions are immutable; choose a new version for edited text');
 let agreementId=old?.id as string|undefined;
 if(!agreementId){agreementId=id('terms');sql.query("INSERT INTO creator_agreement_versions(id,version,title,terms,terms_hash,status) VALUES(?1,?2,?3,?4,?5,'draft')",[agreementId,version,title,terms,termsHash]);}
 if(action==='activate'){
  if(old?.status==='retired')throw new Error('Retired agreement cannot be reactivated');
  if(old?.status!=='active'){
   sql.query("UPDATE creator_agreement_versions SET status='retired' WHERE status='active'");
   sql.query("UPDATE creator_agreement_versions SET status='active',approval_ref=?2,activated_at=CURRENT_TIMESTAMP WHERE id=?1",[agreementId,approvalRef]);
  }
 }
 sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),`operator:${operator}`,`creator.agreement.${action}`,agreementId,{version,termsHash,approvalRef:approvalRef||null}]);
 return {id:agreementId,version,termsHash,status:action==='activate'?'active':old?.status||'draft'};
});
console.log(JSON.stringify(result));db().end();
