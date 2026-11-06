import { z } from 'zod';
import { db, tx, type Sql } from './db';
import { canonicalHash, HttpError, id, requireManager, requireUser, type Actor } from './security';
import { adminGraphql } from './shopify-admin';
import { shopifyProduct } from './shopify';

export const creatorEnabled = () => process.env.APP_MODE === 'preview' && process.env.ENABLE_CREATOR_SUBMISSIONS === 'true';
export function requireCreatorFeature() { if (!creatorEnabled()) throw new HttpError(404, 'CREATOR_WORKFLOW_DISABLED'); }
const safeUrl = z.string().url().max(1000).refine(value => { try { return new URL(value).protocol === 'https:'; } catch { return false; } }, 'HTTPS_REQUIRED');
const variant = z.object({ key:z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/), label:z.string().trim().min(1).max(120), supplierRef:z.string().trim().min(1).max(200), priceMinor:z.number().int().min(1).max(10_000_000), estimatedCostMinor:z.number().int().min(0).max(10_000_000) }).strict();
const schedule=z.object({
 creatorParty:z.string().trim().min(3).max(160),raidGuildParty:z.string().trim().min(3).max(160),odyssyParty:z.string().trim().min(3).max(160),
 effectiveDate:z.iso.date(),creatorBps:z.literal(9000),raidGuildBps:z.literal(1000),
 teamShares:z.array(z.object({recipient:z.string().trim().min(2).max(160),shareBps:z.number().int().min(1).max(10000)}).strict()).min(1).max(20),
 basis:z.literal('net_after_attributable_costs_and_odyssy_fee'),costFeeEvidenceRef:z.string().trim().min(8).max(500),
 payoutTerms:z.string().trim().min(8).max(2000),lossReserveTerms:z.string().trim().min(8).max(2000),
 disputeLegalTerms:z.string().trim().min(8).max(2000),signedEvidenceRef:z.string().trim().min(8).max(500),
}).strict().superRefine((value,ctx)=>{if(value.teamShares.reduce((sum,share)=>sum+share.shareBps,0)!==10000)ctx.addIssue({code:'custom',message:'Team shares must total 100%',path:['teamShares']});});
export const submissionBody = z.object({
 title:z.string().trim().min(3).max(160), description:z.string().trim().min(10).max(5000), attribution:z.string().trim().min(2).max(160),
 provider:z.enum(['printful','contrado','lulu']), providerRef:z.string().trim().min(1).max(200), providerUrl:safeUrl,
 previews:z.array(safeUrl).max(8), variants:z.array(variant).min(1).max(100),
 costEvidenceRef:z.string().trim().min(1).max(500), shippingEvidenceRef:z.string().trim().min(1).max(500),
 shippingAssumptions:z.string().trim().min(3).max(1000), rightsNotes:z.string().trim().min(10).max(2000),
 schedule:schedule.optional(),
}).strict().superRefine((body,ctx)=>{
 const keys=new Set(body.variants.map(v=>v.key));
 if(keys.size!==body.variants.length)ctx.addIssue({code:'custom',message:'Variant keys must be unique',path:['variants']});
 if(body.variants.some(v=>v.estimatedCostMinor>v.priceMinor))ctx.addIssue({code:'custom',message:'Proposed price cannot be below estimated cost',path:['variants']});
 const host=new URL(body.providerUrl).hostname.toLowerCase();
 if(!({printful:['printful.com'],contrado:['contrado.com'],lulu:['lulu.com']}[body.provider].some(domain=>host===domain||host.endsWith('.'+domain))))ctx.addIssue({code:'custom',message:'Provider URL must belong to selected provider',path:['providerUrl']});
});
export type CreatorBody=z.infer<typeof submissionBody>;
const parsed=(input:unknown):CreatorBody=>{const result=submissionBody.safeParse(input);if(!result.success)throw new HttpError(422,'INVALID_CREATOR_SUBMISSION');return result.data;};
const audit=(sql:Sql,a:Actor,action:string,resource:string,detail:unknown={})=>sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,action,resource,detail]);
const transact=<T>(external:Sql|undefined,run:(sql:Sql)=>T):T=>external?run(external):tx(run);
const activeAgreement=(sql:Sql)=>sql.query("SELECT * FROM creator_agreement_versions WHERE status='active'").rows[0];
function owner(a:Actor,requireFresh=true):string {
 requireCreatorFeature();
 if(a.kind==='user') {
  const user=requireUser(a);
  if(requireFresh&&(!a.portalAuthenticated||!a.portalMember))throw new HttpError(403,'FRESH_PORTAL_MEMBER_REQUIRED');
  return user;
 }
 if(a.kind==='agent'&&a.userId&&a.creatorId===a.userId&&a.scopes.includes('submissions:write:own')){
  const fresh=db().query("SELECT 1 FROM sessions WHERE user_id=?1 AND portal_authenticated_until>CURRENT_TIMESTAMP AND portal_member_until>CURRENT_TIMESTAMP AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP LIMIT 1",[a.userId]);
  if(!fresh.rowCount)throw new HttpError(403,'FRESH_PORTAL_MEMBER_REQUIRED');
  return a.userId;
 }
 throw new HttpError(403,'CREATOR_REQUIRED');
}
function accepted(sql:Sql,userId:string) {
 const agreement=activeAgreement(sql);
 if(!agreement)throw new HttpError(409,'ACTIVE_CREATOR_AGREEMENT_REQUIRED');
 const consent=sql.query('SELECT 1 FROM creator_agreement_acceptances WHERE user_id=?1 AND agreement_id=?2 AND terms_hash=?3',[userId,agreement.id,agreement.terms_hash]);
 if(!consent.rowCount)throw new HttpError(409,'CREATOR_AGREEMENT_ACCEPTANCE_REQUIRED');
 return agreement;
}
function requireAccepted(a:Actor,sql:Sql) {return accepted(sql,owner(a));}
function one(sql:Sql,submissionId:string) {
 const row=sql.query('SELECT s.*,r.body,r.body_hash FROM creator_submissions s JOIN creator_revisions r ON r.submission_id=s.id AND r.revision=s.current_revision WHERE s.id=?1',[submissionId]).rows[0];
 if(!row)throw new HttpError(404,'NOT_FOUND');
 return row;
}
const visible=(a:Actor,row:any)=>{if(a.kind==='user'&&a.roles.includes('manager')&&row.status!=='draft')return true;try{return owner(a,false)===row.owner_user_id;}catch{return false;}};
function manager(a:Actor):string {requireCreatorFeature();const user=requireManager(a);if(!a.portalAuthenticated||!a.portalMember)throw new HttpError(403,'FRESH_PORTAL_MEMBER_REQUIRED');return user;}
export function agreementFor(a:Actor){const user=owner(a);const sql=db();const active=activeAgreement(sql);const acceptedRow=active&&sql.query('SELECT accepted_at FROM creator_agreement_acceptances WHERE user_id=?1 AND agreement_id=?2 AND terms_hash=?3',[user,active.id,active.terms_hash]).rows[0];return {agreement:active?{id:active.id,version:active.version,title:active.title,terms:active.terms,termsHash:active.terms_hash}:null,acceptedAt:acceptedRow?.accepted_at||null};}
export function acceptAgreement(a:Actor,input:unknown,external?:Sql){requireCreatorFeature();if(a.kind!=='user')throw new HttpError(403,'HUMAN_REQUIRED');const user=owner(a);const data=z.object({agreementId:z.string(),termsHash:z.string().regex(/^[a-f0-9]{64}$/),accepted:z.literal(true)}).strict().safeParse(input);if(!data.success)throw new HttpError(422,'INVALID_ACCEPTANCE');return transact(external,sql=>{const active=activeAgreement(sql);if(!active||active.id!==data.data.agreementId||active.terms_hash!==data.data.termsHash)throw new HttpError(409,'AGREEMENT_CHANGED');sql.query('INSERT INTO creator_agreement_acceptances(id,user_id,agreement_id,terms_hash) VALUES(?1,?2,?3,?4) ON CONFLICT DO NOTHING',[id('acc'),user,active.id,active.terms_hash]);audit(sql,a,'creator.agreement.accept',active.id,{version:active.version,termsHash:active.terms_hash});return {agreementId:active.id,termsHash:active.terms_hash,accepted:true};});}
export function ownList(a:Actor,limit=50,offset=0){const user=owner(a);if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw new HttpError(422,'INVALID_PAGE');return db().query('SELECT s.*,r.body,r.body_hash FROM creator_submissions s JOIN creator_revisions r ON r.submission_id=s.id AND r.revision=s.current_revision WHERE s.owner_user_id=?1 ORDER BY s.updated_at DESC,s.id DESC LIMIT ?2 OFFSET ?3',[user,limit,offset]).rows;}
export function queue(a:Actor,limit=50,offset=0){manager(a);if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)throw new HttpError(422,'INVALID_PAGE');return db().query("SELECT s.*,r.body,r.body_hash FROM creator_submissions s JOIN creator_revisions r ON r.submission_id=s.id AND r.revision=s.current_revision WHERE s.status IN ('submitted','approved','published','changes_requested') ORDER BY s.updated_at DESC,s.id DESC LIMIT ?1 OFFSET ?2",[limit,offset]).rows;}
export function detail(a:Actor,submissionId:string){requireCreatorFeature();const sql=db();const row=one(sql,submissionId);if(!visible(a,row))throw new HttpError(404,'NOT_FOUND');if(a.kind==='user'&&a.roles.includes('manager')&&row.owner_user_id!==a.userId)manager(a);const revisions=sql.query('SELECT revision,body,body_hash,created_at FROM creator_revisions WHERE submission_id=?1 ORDER BY revision DESC',[submissionId]).rows;const reviews=sql.query('SELECT revision,body_hash,decision,reason,created_at FROM creator_reviews WHERE submission_id=?1 ORDER BY created_at DESC',[submissionId]).rows;const bindings=sql.query('SELECT id,revision,shopify_product_id,variant_map,status,created_at,verified_at FROM creator_bindings WHERE submission_id=?1 ORDER BY created_at DESC',[submissionId]).rows;return {...row,revisions,reviews,bindings};}
export function create(a:Actor,input:unknown,external?:Sql){const user=owner(a);const body=parsed(input);return transact(external,sql=>{const submissionId=id('creator');sql.query("INSERT INTO creator_submissions(id,owner_user_id,status,current_revision) VALUES(?1,?2,'draft',1)",[submissionId,user]);sql.query('INSERT INTO creator_revisions(submission_id,revision,body,body_hash) VALUES(?1,1,?2,?3)',[submissionId,body,canonicalHash(body)]);audit(sql,a,'creator.draft.create',submissionId,{revision:1});return one(sql,submissionId);});}
export function edit(a:Actor,submissionId:string,input:unknown,external?:Sql){const user=owner(a);const data=z.object({expectedRevision:z.number().int().positive(),body:submissionBody}).strict().safeParse(input);if(!data.success)throw new HttpError(422,'INVALID_CREATOR_SUBMISSION');return transact(external,sql=>{const old=one(sql,submissionId);if(old.owner_user_id!==user)throw new HttpError(404,'NOT_FOUND');if(!['draft','submitted','changes_requested','approved','published'].includes(old.status))throw new HttpError(409,'EDIT_NOT_ALLOWED');if(old.current_revision!==data.data.expectedRevision)throw new HttpError(409,'STALE_REVISION');const revision=old.current_revision+1;sql.query("UPDATE creator_submissions SET current_revision=?2,approved_revision=NULL,status='draft',updated_at=CURRENT_TIMESTAMP WHERE id=?1",[submissionId,revision]);sql.query('INSERT INTO creator_revisions(submission_id,revision,body,body_hash) VALUES(?1,?2,?3,?4)',[submissionId,revision,data.data.body,canonicalHash(data.data.body)]);audit(sql,a,'creator.draft.edit',submissionId,{revision});return one(sql,submissionId);});}
export function submit(a:Actor,submissionId:string,input:unknown,external?:Sql){const user=owner(a);const data=z.object({expectedRevision:z.number().int().positive(),expectedHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict().safeParse(input);if(!data.success)throw new HttpError(422,'INVALID_SUBMISSION');if(a.kind==='agent'&&!a.scopes.includes('submissions:submit'))throw new HttpError(403,'SCOPE_REQUIRED');return transact(external,sql=>{const agreement=requireAccepted(a,sql);const row=one(sql,submissionId);if(row.owner_user_id!==user)throw new HttpError(404,'NOT_FOUND');if(!['draft','changes_requested'].includes(row.status)||row.current_revision!==data.data.expectedRevision||row.body_hash!==data.data.expectedHash)throw new HttpError(409,'STALE_REVISION');if(!(row.body as CreatorBody).previews.length)throw new HttpError(409,'CREATOR_PREVIEW_REQUIRED');sql.query("UPDATE creator_submissions SET status='submitted',submitted_agreement_id=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[submissionId,agreement.id]);audit(sql,a,'creator.submit',submissionId,{revision:row.current_revision,hash:row.body_hash,agreementId:agreement.id});return one(sql,submissionId);});}
export function review(a:Actor,submissionId:string,input:unknown,external?:Sql){requireCreatorFeature();const managerId=manager(a);const data=z.object({expectedRevision:z.number().int().positive(),expectedHash:z.string().regex(/^[a-f0-9]{64}$/),decision:z.enum(['approve','changes_requested']),reason:z.string().trim().min(8).max(2000),scheduleVerified:z.literal(true).optional(),rightsVerified:z.literal(true).optional(),costsVerified:z.literal(true).optional(),shippingVerified:z.literal(true).optional(),evidenceRef:z.string().trim().min(8).max(500).optional()}).strict().safeParse(input);if(!data.success)throw new HttpError(422,'INVALID_REVIEW');return transact(external,sql=>{const row=one(sql,submissionId);if(row.owner_user_id===managerId)throw new HttpError(403,'SELF_REVIEW_FORBIDDEN');if(row.status!=='submitted'||row.current_revision!==data.data.expectedRevision||row.body_hash!==data.data.expectedHash)throw new HttpError(409,'STALE_REVISION');const active=accepted(sql,row.owner_user_id);if(row.submitted_agreement_id!==active.id)throw new HttpError(409,'AGREEMENT_CHANGED');const body=row.body as CreatorBody;if(data.data.decision==='approve'&&(!body.schedule||!data.data.scheduleVerified||!data.data.rightsVerified||!data.data.costsVerified||!data.data.shippingVerified||!data.data.evidenceRef))throw new HttpError(409,'PRODUCT_SCHEDULE_OR_REVIEW_EVIDENCE_REQUIRED');const checklist={scheduleVerified:!!data.data.scheduleVerified,rightsVerified:!!data.data.rightsVerified,costsVerified:!!data.data.costsVerified,shippingVerified:!!data.data.shippingVerified,evidenceRef:data.data.evidenceRef||null,scheduleHash:body.schedule?canonicalHash(body.schedule):null};sql.query('INSERT INTO creator_reviews(id,submission_id,revision,body_hash,reviewer_user_id,decision,reason,review_checklist) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)',[id('review'),submissionId,row.current_revision,row.body_hash,managerId,data.data.decision,data.data.reason,checklist]);sql.query('UPDATE creator_submissions SET status=?2,approved_revision=?3,updated_at=CURRENT_TIMESTAMP WHERE id=?1',[submissionId,data.data.decision==='approve'?'approved':'changes_requested',data.data.decision==='approve'?row.current_revision:null]);audit(sql,a,'creator.review',submissionId,{revision:row.current_revision,decision:data.data.decision,checklist});return one(sql,submissionId);});}
const gid=/^gid:\/\/shopify\/Product\/[1-9][0-9]{0,19}$/;
const variantGid=/^gid:\/\/shopify\/ProductVariant\/[1-9][0-9]{0,19}$/;
export function registerBinding(a:Actor,submissionId:string,input:unknown,external?:Sql){requireCreatorFeature();const managerId=manager(a);const data=z.object({expectedRevision:z.number().int().positive(),expectedHash:z.string().regex(/^[a-f0-9]{64}$/),shopifyProductId:z.string().regex(gid),variantMap:z.record(z.string(),z.string().regex(variantGid))}).strict().safeParse(input);if(!data.success)throw new HttpError(422,'INVALID_BINDING');return transact(external,sql=>{const row=one(sql,submissionId);if(row.owner_user_id===managerId)throw new HttpError(403,'SELF_PUBLICATION_FORBIDDEN');if(row.status!=='approved'||row.approved_revision!==data.data.expectedRevision||row.body_hash!==data.data.expectedHash)throw new HttpError(409,'STALE_APPROVAL');const agreement=accepted(sql,row.owner_user_id);if(row.submitted_agreement_id!==agreement.id)throw new HttpError(409,'AGREEMENT_CHANGED');const keys=(row.body as CreatorBody).variants.map(v=>v.key);if(keys.length!==Object.keys(data.data.variantMap).length||keys.some(key=>!data.data.variantMap[key])||new Set(Object.values(data.data.variantMap)).size!==keys.length)throw new HttpError(422,'VARIANT_MAP_MISMATCH');if(sql.query('SELECT 1 FROM creator_bindings WHERE shopify_product_id=?1',[data.data.shopifyProductId]).rowCount)throw new HttpError(409,'PRODUCT_ALREADY_BOUND');const bindingId=id('binding');sql.query("INSERT INTO creator_bindings(id,submission_id,revision,body_hash,shopify_product_id,variant_map,status,registered_by) VALUES(?1,?2,?3,?4,?5,?6,'candidate',?7)",[bindingId,submissionId,row.current_revision,row.body_hash,data.data.shopifyProductId,data.data.variantMap,managerId]);audit(sql,a,'creator.binding.register',bindingId,{submissionId,revision:row.current_revision});return {id:bindingId,status:'candidate',shopifyProductId:data.data.shopifyProductId};});}
const productQuery=`query CreatorProduct($id: ID!) { node(id:$id) { ... on Product { id status title variants(first:100) { pageInfo { hasNextPage } nodes { id title price inventoryItem { requiresShipping } } } } } }`;
type AdminReadback={id:string;status:string;title:string;variants:{pageInfo:{hasNextPage:boolean};nodes:{id:string;title:string;price:string;inventoryItem:{requiresShipping:boolean}}[]}};
async function readback(productId:string){
 const result=await adminGraphql<{node:AdminReadback|null}>(productQuery,{id:productId});
 const admin=result.node;
 if(!admin||admin.id!==productId||admin.variants?.pageInfo?.hasNextPage||!Array.isArray(admin.variants?.nodes))throw new HttpError(409,'SHOPIFY_BINDING_MISMATCH');
 const storefront=await shopifyProduct(productId);
 if(storefront.id!==productId)throw new HttpError(409,'STOREFRONT_BINDING_MISMATCH');
 const snapshot={admin:{id:admin.id,status:admin.status,title:admin.title,variants:admin.variants.nodes.map(v=>({id:v.id,title:v.title,price:v.price,requiresShipping:v.inventoryItem?.requiresShipping}))},storefront:{id:storefront.id,handle:storefront.slug,title:storefront.body.title,description:normalizeDescription(storefront.body.description),type:storefront.body.type,variants:storefront.body.variants,images:storefront.body.images}};
 return {admin,storefront,snapshot,snapshotHash:canonicalHash(snapshot)};
}
const normalizeDescription=(value:string)=>value.replace(/\s+/gu,' ').trim();
function presentationMismatch(current:Awaited<ReturnType<typeof readback>>,body:CreatorBody,variantMap:Record<string,string>):string[]{
 const reasons:string[]=[];const {admin,storefront}=current;
 if(admin.status!=='ACTIVE'||admin.title.trim()!==body.title||storefront.body.title.trim()!==body.title||storefront.body.type!=='physical')reasons.push('PRODUCT_PRESENTATION_MISMATCH');
 if(normalizeDescription(storefront.body.description)!==normalizeDescription(body.description))reasons.push('DESCRIPTION_MISMATCH');
 if(admin.variants.nodes.length!==body.variants.length||storefront.body.variants.length!==body.variants.length||storefront.body.variantsTruncated)reasons.push('VARIANT_COUNT_MISMATCH');
 if(!storefront.body.images.length)reasons.push('GALLERY_MISSING');
 for(const proposed of body.variants){const variantId=variantMap[proposed.key],a=admin.variants.nodes.find(v=>v.id===variantId),s=storefront.body.variants.find(v=>v.id===variantId);
  if(!a||!s||a.title.trim()!==proposed.label||s.title.trim()!==proposed.label||a.inventoryItem?.requiresShipping!==true||!/^\d+(\.\d{1,2})?$/.test(a.price)||Math.round(Number(a.price)*100)!==proposed.priceMinor||s.priceMinor!==proposed.priceMinor||s.currency!=='USD'||!s.available)reasons.push(`VARIANT_MISMATCH:${proposed.key}`);
 }
 return reasons;
}
export async function verifyBinding(a:Actor,bindingId:string,idemKey?:string,input?:unknown){
 requireCreatorFeature();const managerId=manager(a);if(!idemKey||idemKey.length<8||idemKey.length>128)throw new HttpError(400,'IDEMPOTENCY_KEY_REQUIRED');
 const proof=z.object({expectedRevision:z.number().int().positive(),expectedHash:z.string().regex(/^[a-f0-9]{64}$/),expectedSnapshotHash:z.string().regex(/^[a-f0-9]{64}$/),artworkApproved:z.literal(true),variantPresentationApproved:z.literal(true),attestationEvidenceRef:z.string().trim().min(8).max(500)}).strict().safeParse(input);
 if(!proof.success)throw new HttpError(422,'PRESENTATION_ATTESTATION_REQUIRED');
 const operation='creator.binding.verify',requestHash=canonicalHash({bindingId,proof:proof.data});
 const replay=db().query('SELECT request_hash,response FROM idempotency WHERE actor_key=?1 AND operation=?2 AND idem_key=?3',[a.key,operation,idemKey]).rows[0];
 if(replay){if(replay.request_hash!==requestHash)throw new HttpError(409,'IDEMPOTENCY_CONFLICT');return replay.response as {id:string;status:string;shopifyProductId:string;handle:string};}
 const existing=db().query("SELECT b.*,s.owner_user_id,s.current_revision,s.approved_revision,s.status submission_status,s.submitted_agreement_id,r.body,r.body_hash current_hash FROM creator_bindings b JOIN creator_submissions s ON s.id=b.submission_id JOIN creator_revisions r ON r.submission_id=s.id AND r.revision=s.current_revision WHERE b.id=?1",[bindingId]).rows[0];
 if(!existing)throw new HttpError(404,'NOT_FOUND');if(existing.owner_user_id===managerId)throw new HttpError(403,'SELF_PUBLICATION_FORBIDDEN');
 if(existing.status!=='candidate'||existing.submission_status!=='approved'||existing.revision!==existing.current_revision||existing.current_hash!==existing.body_hash||existing.approved_revision!==existing.revision||proof.data.expectedRevision!==existing.revision||proof.data.expectedHash!==existing.body_hash)throw new HttpError(409,'STALE_APPROVAL');
 const currentReadback=await readback(existing.shopify_product_id);
 if(currentReadback.snapshotHash!==proof.data.expectedSnapshotHash)throw new HttpError(409,'SHOPIFY_SNAPSHOT_CHANGED');
 if(presentationMismatch(currentReadback,existing.body as CreatorBody,existing.variant_map).length)throw new HttpError(409,'SHOPIFY_BINDING_MISMATCH');
 return tx(sql=>{
  const concurrent=sql.query('SELECT request_hash,response FROM idempotency WHERE actor_key=?1 AND operation=?2 AND idem_key=?3',[a.key,operation,idemKey]).rows[0];
  if(concurrent){if(concurrent.request_hash!==requestHash)throw new HttpError(409,'IDEMPOTENCY_CONFLICT');return concurrent.response as {id:string;status:string;shopifyProductId:string;handle:string};}
  const current=one(sql,existing.submission_id),binding=sql.query('SELECT * FROM creator_bindings WHERE id=?1',[bindingId]).rows[0];
  if(current.owner_user_id===managerId||current.status!=='approved'||current.approved_revision!==existing.revision||current.current_revision!==existing.revision||current.body_hash!==existing.body_hash||binding.status!=='candidate')throw new HttpError(409,'STALE_APPROVAL');
  const agreement=accepted(sql,current.owner_user_id);if(current.submitted_agreement_id!==agreement.id)throw new HttpError(409,'AGREEMENT_CHANGED');
  const snapshot={readback:currentReadback.snapshot,snapshotHash:currentReadback.snapshotHash,verifiedRevision:existing.revision,bodyHash:existing.body_hash,attestation:{managerId,artworkApproved:true,variantPresentationApproved:true,evidenceRef:proof.data.attestationEvidenceRef}};
  sql.query("UPDATE creator_bindings SET status='verified',snapshot=?2,verified_by=?3,verified_at=CURRENT_TIMESTAMP WHERE id=?1",[bindingId,snapshot,managerId]);
  sql.query("UPDATE creator_submissions SET status='published',published_revision=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[existing.submission_id,existing.revision]);
  audit(sql,a,'creator.binding.verify',bindingId,{submissionId:existing.submission_id,revision:existing.revision,productId:existing.shopify_product_id,snapshotHash:currentReadback.snapshotHash,attestationEvidenceRef:proof.data.attestationEvidenceRef});
  const output={id:bindingId,status:'verified',shopifyProductId:existing.shopify_product_id,handle:currentReadback.storefront.slug};
  sql.query('INSERT INTO idempotency(actor_key,operation,idem_key,request_hash,status,response) VALUES(?1,?2,?3,?4,200,?5)',[a.key,operation,idemKey,requestHash,output]);return output;
 });
}
export async function bindingPreview(a:Actor,bindingId:string){const managerId=manager(a);const binding=db().query("SELECT b.*,s.owner_user_id,s.current_revision,s.approved_revision,s.status submission_status,r.body,r.body_hash FROM creator_bindings b JOIN creator_submissions s ON s.id=b.submission_id JOIN creator_revisions r ON r.submission_id=b.submission_id AND r.revision=b.revision WHERE b.id=?1",[bindingId]).rows[0];if(!binding)throw new HttpError(404,'NOT_FOUND');if(binding.owner_user_id===managerId)throw new HttpError(403,'SELF_PUBLICATION_FORBIDDEN');if(binding.status!=='candidate'||binding.submission_status!=='approved'||binding.current_revision!==binding.revision||binding.approved_revision!==binding.revision)throw new HttpError(409,'STALE_APPROVAL');const current=await readback(binding.shopify_product_id);return {bindingId,revision:binding.revision,bodyHash:binding.body_hash,expected:binding.body,actual:current.snapshot,mismatches:presentationMismatch(current,binding.body,binding.variant_map),snapshotHash:current.snapshotHash};}
export function quarantineBinding(a:Actor,bindingId:string,input:unknown,external?:Sql){const managerId=manager(a);const data=z.object({reason:z.string().trim().min(8).max(2000)}).strict().safeParse(input);if(!data.success)throw new HttpError(422,'QUARANTINE_REASON_REQUIRED');return transact(external,sql=>{const binding=sql.query('SELECT * FROM creator_bindings WHERE id=?1',[bindingId]).rows[0];if(!binding)throw new HttpError(404,'NOT_FOUND');const submission=one(sql,binding.submission_id);if(submission.owner_user_id===managerId)throw new HttpError(403,'SELF_PUBLICATION_FORBIDDEN');if(binding.status!=='verified')throw new HttpError(409,'BINDING_NOT_VERIFIED');sql.query("UPDATE creator_bindings SET status='revoked' WHERE id=?1",[bindingId]);if(submission.published_revision===binding.revision)sql.query("UPDATE creator_submissions SET published_revision=NULL,status=CASE WHEN status='published' THEN 'approved' ELSE status END,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[binding.submission_id]);audit(sql,a,'creator.binding.quarantine',bindingId,{reason:data.data.reason,productId:binding.shopify_product_id,revision:binding.revision});return {id:bindingId,status:'revoked',shopifyProductId:binding.shopify_product_id};});}
export async function catalogVisible(productId:string):Promise<boolean>{const binding=db().query('SELECT * FROM creator_bindings WHERE shopify_product_id=?1',[productId]).rows[0];if(!binding)return true;if(binding.status!=='verified'||!binding.snapshot?.readback||!binding.snapshot?.snapshotHash)return false;try{const current=await readback(productId);return current.snapshotHash===binding.snapshot.snapshotHash;}catch{return false;}}
export async function assertBoundProductCurrent(productId:string):Promise<void>{if(!await catalogVisible(productId))throw new HttpError(409,'CREATOR_BINDING_NOT_CURRENT');}
