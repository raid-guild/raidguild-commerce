import { db, tx, type Sql } from './db';
import { type Actor, HttpError, id } from './security';

type FinanceRole='finance_preparer'|'finance_approver'|'guild_finance'|'guild_finance_approver';
export const LAUNCH_POLICY_PROPOSAL={status:'proposal' as const,feeBasis:'net_product_sales_v1' as const,feeBps:300,minimumFeeMinor:0,feeMode:'floor' as const,reserveBps:0};
type FeeBasis='net_after_costs_v1'|'net_product_sales_v1';
function requireFinance(a:Actor,role:FinanceRole){if(a.kind!=='user'||!a.roles.includes(role))throw new HttpError(403,'FINANCE_ROLE_REQUIRED');return a.userId!;}
export function requireFinancePreparer(a:Actor,allowScopedAgent=false){
  if(allowScopedAgent&&a.kind==='agent'&&agentHas(a,'finance:prepare:odyssy','finance_preparer'))return a.userId!;
  return requireFinance(a,'finance_preparer');
}
function agentHas(a:Actor,scope:string,role:string){return a.kind==='agent'&&!!a.userId&&a.scopes.includes(scope)&&db().query('SELECT 1 FROM role_assignments WHERE user_id=?1 AND role=?2',[a.userId,role]).rowCount===1;}
function anyFinance(a:Actor){if(agentHas(a,'finance:read:odyssy','finance_preparer')||agentHas(a,'finance:read:guild','guild_finance')||agentHas(a,'finance:prepare:odyssy','finance_preparer'))return;if(a.kind!=='user'||!['finance_preparer','finance_approver','guild_finance','guild_finance_approver'].some(x=>a.roles.includes(x)))throw new HttpError(403,'FINANCE_ROLE_REQUIRED');}
function odyssyFinance(a:Actor){return a.kind==='user'&&a.roles.some(x=>x==='finance_preparer'||x==='finance_approver')||agentHas(a,'finance:read:odyssy','finance_preparer')||agentHas(a,'finance:prepare:odyssy','finance_preparer');}
function date(value:unknown):string{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(`${value}T00:00:00Z`))||new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)!==value)throw new HttpError(422,'INVALID_PERIOD');return value;}
function integer(value:unknown,min:number,max:number):number{if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)throw new HttpError(422,'INVALID_AMOUNT');return Number(value);}
function text(value:unknown,max=500):string{if(typeof value!=='string'||!value.trim()||value.length>max)throw new HttpError(422,'INVALID_EVIDENCE');return value.trim();}

export function financeOverview(a:Actor){
  anyFinance(a);
  const odyssy=odyssyFinance(a);
  return {
    launchPolicyProposal:odyssy?LAUNCH_POLICY_PROPOSAL:null,
    collectibleGas:odyssy?db().query("SELECT r.public_id,r.checkout_id,r.status,t.tx_hash,t.chain_id,t.gas_used,t.effective_gas_price,t.fee_wei FROM collectible_receipts r JOIN collectible_transactions t ON t.receipt_id=r.id ORDER BY t.updated_at DESC LIMIT 250").rows:[],
    events:odyssy?db().query("SELECT e.id,e.checkout_id,e.kind,e.amount_minor,e.currency,e.source,e.created_at,COALESCE(c.checkout_mode,'unknown') checkout_mode FROM commerce_financial_events e LEFT JOIN checkout_attempts c ON c.id=e.checkout_id ORDER BY e.created_at DESC LIMIT 250").rows:[],
    costs:odyssy?db().query('SELECT id,checkout_id,checkout_mode,category,amount_minor,status,evidence_ref,entered_by,verified_by,created_at FROM commerce_costs ORDER BY created_at DESC LIMIT 250').rows:[],
    costCredits:odyssy?db().query('SELECT id,original_cost_id,checkout_mode,amount_minor,status,evidence_ref,entered_by,verified_by,effective_on,created_at FROM commerce_cost_credits ORDER BY created_at DESC LIMIT 250').rows:[],
    exceptions:odyssy?financeExceptions():[],
    policies:odyssy?db().query('SELECT * FROM settlement_policies ORDER BY effective_from DESC').rows:[],
    statements:odyssy?db().query('SELECT id,period_start,period_end,version,status,snapshot,prepared_by,approved_by,payment_ref FROM settlement_statements ORDER BY period_end DESC,version DESC LIMIT 100').rows:db().query("SELECT id,period_start,period_end,version,status,snapshot,payment_ref FROM settlement_statements WHERE status IN ('approved','paid') ORDER BY period_end DESC,version DESC LIMIT 100").rows.map(row=>({id:row.id,period_start:row.period_start,period_end:row.period_end,version:row.version,status:row.status,payment_ref:row.payment_ref,snapshot:{totals:{netSalesMinor:row.snapshot.totals.netSalesMinor,productSalesMinor:row.snapshot.totals.productSalesMinor,productRefundsMinor:row.snapshot.totals.productRefundsMinor,buyerShippingCollectedMinor:row.snapshot.totals.buyerShippingCollectedMinor,feeBaseMinor:row.snapshot.totals.feeBaseMinor,verifiedCostsMinor:row.snapshot.totals.verifiedCostsMinor,adminFeeMinor:row.snapshot.totals.adminFeeMinor,reserveMinor:row.snapshot.totals.reserveMinor,payableMinor:row.snapshot.totals.payableMinor},exceptions:[]}})),
    creatorAllocations:a.roles.some(role=>role==='guild_finance'||role==='guild_finance_approver')||agentHas(a,'finance:read:guild','guild_finance')?db().query('SELECT id,settlement_id,creator_ref,amount_minor,status,evidence_ref,payment_ref,entered_by,approved_by FROM creator_allocations ORDER BY created_at DESC LIMIT 250').rows:[],
    physicalOrders:odyssy?db().query("SELECT id,product_id,variant_id,checkout_mode,status,amount_minor,shipping_minor,tax_minor,refunded_minor,refunded_shipping_minor,fulfillment_status,supplier_status,supplier_reference,tracking_reference,shopify_cancelled_at,product_snapshot FROM checkout_attempts WHERE product_kind='physical' ORDER BY created_at DESC LIMIT 250").rows.map(({product_snapshot,...row})=>({...row,provider:product_snapshot.provider,productTitle:product_snapshot.productTitle,variantTitle:product_snapshot.variantTitle})):[],
  };
}
export function financeExceptions(){
  const missingFees=db().query("SELECT c.id checkout_id,'PAYMENT_FEE_MISSING' code FROM checkout_attempts c WHERE c.checkout_mode='live' AND c.status IN ('paid','refunded') AND NOT EXISTS(SELECT 1 FROM commerce_costs x WHERE x.checkout_id=c.id AND x.category='payment_fee' AND x.status='verified')").rows;
  const physicalEvidence=db().query("SELECT id checkout_id,'SUPPLIER_COST_UNVERIFIED' code FROM checkout_attempts WHERE product_kind='physical' AND checkout_mode='shopify_test' AND status IN ('pending','paid','refunded','needs_review') AND COALESCE(json_extract(product_snapshot,'$.costVerified'),0)<>1 UNION ALL SELECT id checkout_id,'BUYER_SHIPPING_UNVERIFIED' code FROM checkout_attempts WHERE product_kind='physical' AND checkout_mode='shopify_test' AND status IN ('pending','paid','refunded','needs_review') AND COALESCE(json_extract(product_snapshot,'$.buyerShippingVerified'),0)<>1").rows;
  const unverified=db().query("SELECT checkout_id,'COST_UNVERIFIED' code FROM commerce_costs WHERE status='unverified'").rows;
  const checkouts=db().query("SELECT id checkout_id,'CHECKOUT_NEEDS_REVIEW' code FROM checkout_attempts WHERE status='needs_review'").rows;
  const webhooks=db().query("SELECT delivery_id webhook_id,'WEBHOOK_NEEDS_REVIEW' code FROM shopify_webhook_inbox WHERE status='needs_review'").rows;
  const supplier=db().query("SELECT id checkout_id,'SUPPLIER_COST_UNVERIFIED' code FROM checkout_attempts c WHERE c.product_kind='physical' AND c.checkout_mode='live' AND c.status IN ('paid','refunded') AND NOT EXISTS(SELECT 1 FROM commerce_costs x WHERE x.checkout_id=c.id AND x.category='production' AND x.status='verified') UNION ALL SELECT id checkout_id,'SUPPLIER_ROUTE_UNSUBMITTED' code FROM checkout_attempts c WHERE c.product_kind='physical' AND c.checkout_mode='live' AND c.status='paid' AND c.supplier_status='unsubmitted' UNION ALL SELECT id checkout_id,'SUPPLIER_EXCEPTION' code FROM checkout_attempts c WHERE c.product_kind='physical' AND c.checkout_mode='live' AND c.supplier_status IN ('failed','cancelled') UNION ALL SELECT id checkout_id,'CANCELLED_ORDER_NEEDS_REVIEW' code FROM checkout_attempts c WHERE c.product_kind='physical' AND c.checkout_mode='live' AND c.shopify_cancelled_at IS NOT NULL AND c.status='paid'").rows;
  const unclassified=db().query("SELECT checkout_id,'UNCLASSIFIED_CHECKOUT_EVENT' code FROM commerce_financial_events e LEFT JOIN checkout_attempts c ON c.id=e.checkout_id WHERE c.checkout_mode IS NULL OR c.checkout_mode='unknown' UNION ALL SELECT checkout_id,'UNCLASSIFIED_COST' code FROM commerce_costs WHERE checkout_mode='unknown'").rows;
  const pendingCredits=db().query("SELECT c.checkout_id,'COST_CREDIT_UNVERIFIED' code FROM commerce_cost_credits x JOIN commerce_costs c ON c.id=x.original_cost_id WHERE x.status='unverified'").rows;
  return [...missingFees,...physicalEvidence,...supplier,...unclassified,...unverified,...pendingCredits,...checkouts,...webhooks];
}
export function recordPhysicalOperation(a:Actor,checkoutId:string,input:Record<string,unknown>){
  const user=requireFinance(a,'finance_preparer');
  const kind=input.kind;
  if(!['supplier_ordered','supplier_failed','supplier_cancelled','supplier_shipped','supplier_delivered','note'].includes(String(kind)))throw new HttpError(422,'INVALID_SUPPLIER_EVENT');
  const reference=text(input.reference,200),detail=input.detail===undefined?null:text(input.detail,500);
  return tx(sql=>{
    const checkout=sql.query("SELECT status,product_kind,supplier_status FROM checkout_attempts WHERE id=?1",[checkoutId]).rows[0];
    if(!checkout||checkout.product_kind!=='physical')throw new HttpError(404,'CHECKOUT_NOT_FOUND');
    if(checkout.status!=='paid'&&checkout.status!=='refunded')throw new HttpError(409,'ORDER_NOT_PAID');
    const next:Record<string,string>={supplier_ordered:'ordered',supplier_failed:'failed',supplier_cancelled:'cancelled',supplier_shipped:'shipped',supplier_delivered:'delivered'};
    if(kind==='supplier_shipped'&&!['ordered','shipped'].includes(checkout.supplier_status)||kind==='supplier_delivered'&&!['shipped','delivered'].includes(checkout.supplier_status))throw new HttpError(409,'SUPPLIER_STATUS_SEQUENCE');
    const eventId=id('sop');
    sql.query('INSERT INTO physical_order_events(id,checkout_id,event_kind,reference,detail,actor_key) VALUES(?1,?2,?3,?4,?5,?6)',[eventId,checkoutId,kind,reference,detail,a.key]);
    if(kind!=='note')sql.query('UPDATE checkout_attempts SET supplier_status=?2,supplier_reference=CASE WHEN ?3=\'supplier_ordered\' THEN ?4 ELSE supplier_reference END,tracking_reference=CASE WHEN ?3=\'supplier_shipped\' THEN ?4 ELSE tracking_reference END,updated_at=CURRENT_TIMESTAMP WHERE id=?1',[checkoutId,next[String(kind)],kind,reference]);
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,'physical.supplier_event',checkoutId,{eventId,kind,reference,detail}]);
    return {id:eventId,checkoutId,supplierStatus:next[String(kind)]||checkout.supplier_status};
  });
}
export function enterCost(a:Actor,input:Record<string,unknown>){
  const user=requireFinance(a,'finance_preparer');
  const category=text(input.category,40);
  if(!['production','shipping','payment_fee','platform','refund_fee','other'].includes(category))throw new HttpError(422,'INVALID_COST_CATEGORY');
  const amount=integer(input.amountMinor,0,100_000_000),sourceKey=text(input.sourceKey,150),evidenceRef=text(input.evidenceRef,500);
  const checkoutId=input.checkoutId===null||input.checkoutId===undefined?null:text(input.checkoutId,100);
  return tx(sql=>{
    const old=sql.query('SELECT id FROM commerce_costs WHERE source_key=?1',[sourceKey]);if(old.rowCount||sql.query('SELECT 1 FROM commerce_cost_credits WHERE source_key=?1',[sourceKey]).rowCount)throw new HttpError(409,'COST_SOURCE_EXISTS');
    const checkout=checkoutId?sql.query('SELECT checkout_mode FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0]:null;
    if(checkoutId&&!checkout)throw new HttpError(404,'CHECKOUT_NOT_FOUND');
    const mode=checkout?.checkout_mode||input.checkoutMode;
    if(!['shopify_test','live'].includes(mode)||input.checkoutMode&&input.checkoutMode!==mode)throw new HttpError(422,'COST_MODE_REQUIRED');
    const costId=id('cst');sql.query("INSERT INTO commerce_costs(id,source_key,checkout_id,category,amount_minor,currency,evidence_ref,entered_by,checkout_mode) VALUES(?1,?2,?3,?4,?5,'USD',?6,?7,?8)",[costId,sourceKey,checkoutId,category,amount,evidenceRef,user,mode]);
    return {id:costId,status:'unverified'};
  });
}
export function verifyCost(a:Actor,costId:string,decision:'verified'|'rejected'){
  const user=requireFinance(a,'finance_approver');
  if(!['verified','rejected'].includes(decision))throw new HttpError(422,'INVALID_DECISION');
  return tx(sql=>{
    const cost=sql.query('SELECT * FROM commerce_costs WHERE id=?1',[costId]).rows[0];
    if(!cost)throw new HttpError(404,'NOT_FOUND');
    if(cost.status!=='unverified')throw new HttpError(409,'COST_ALREADY_REVIEWED');
    if(cost.entered_by===user)throw new HttpError(403,'SELF_APPROVAL');
    let effectiveOn:string|null=null;
    if(decision==='verified'){
      const eventKind=cost.category==='refund_fee'?'refund':'sale';
      const event=cost.checkout_id?sql.query('SELECT date(created_at) event_date FROM commerce_financial_events WHERE checkout_id=?1 AND kind=?2 ORDER BY created_at LIMIT 1',[cost.checkout_id,eventKind]).rows[0]:null;
      if(cost.checkout_id&&!event)throw new HttpError(409,'COST_EVENT_NOT_RECONCILED');
      const eventDate=event?.event_date||sql.query("SELECT date('now') today").rows[0].today;
      const prior=sql.query("SELECT period_end FROM settlement_statements WHERE period_start<=?1 AND period_end>=?1 AND status IN ('approved','paid') ORDER BY period_end DESC LIMIT 1",[eventDate]).rows[0];
      effectiveOn=prior?sql.query("SELECT max(date('now'),date(?1,'+1 day')) effective",[prior.period_end]).rows[0].effective:eventDate;
    }
    sql.query('UPDATE commerce_costs SET status=?2,verified_by=?3,verified_at=CURRENT_TIMESTAMP,effective_on=?4 WHERE id=?1',[costId,decision,user,effectiveOn]);
    return {id:costId,status:decision};
  });
}
export function enterCostCredit(a:Actor,input:Record<string,unknown>){
  const user=requireFinance(a,'finance_preparer');
  const originalCostId=text(input.originalCostId,100),sourceKey=text(input.sourceKey,150),amount=integer(input.amountMinor,1,100_000_000),evidenceRef=text(input.evidenceRef);
  return tx(sql=>{
    const cost=sql.query('SELECT id,amount_minor,status,checkout_mode FROM commerce_costs WHERE id=?1',[originalCostId]).rows[0];
    if(!cost||cost.status!=='verified'||!['live','shopify_test'].includes(cost.checkout_mode))throw new HttpError(409,'ORIGINAL_COST_NOT_VERIFIED');
    if(sql.query('SELECT 1 FROM commerce_costs WHERE source_key=?1',[sourceKey]).rowCount||sql.query('SELECT 1 FROM commerce_cost_credits WHERE source_key=?1',[sourceKey]).rowCount)throw new HttpError(409,'COST_SOURCE_EXISTS');
    const used=sql.query("SELECT COALESCE(SUM(amount_minor),0) n FROM commerce_cost_credits WHERE original_cost_id=?1 AND status IN ('unverified','verified')",[originalCostId]).rows[0].n;
    if(used+amount>cost.amount_minor)throw new HttpError(409,'CREDIT_EXCEEDS_ORIGINAL_COST');
    const creditId=id('crc');
    sql.query("INSERT INTO commerce_cost_credits(id,source_key,original_cost_id,amount_minor,currency,evidence_ref,checkout_mode,entered_by) VALUES(?1,?2,?3,?4,'USD',?5,?6,?7)",[creditId,sourceKey,originalCostId,amount,evidenceRef,cost.checkout_mode,user]);
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,'finance.cost_credit.enter',creditId,{originalCostId,sourceKey,amountMinor:amount,evidenceRef}]);
    return {id:creditId,status:'unverified',checkoutMode:cost.checkout_mode};
  });
}
export function verifyCostCredit(a:Actor,creditId:string,decision:'verified'|'rejected'){
  const user=requireFinance(a,'finance_approver');
  if(!['verified','rejected'].includes(decision))throw new HttpError(422,'INVALID_DECISION');
  return tx(sql=>{
    const credit=sql.query('SELECT * FROM commerce_cost_credits WHERE id=?1',[creditId]).rows[0];
    if(!credit)throw new HttpError(404,'NOT_FOUND');
    if(credit.status!=='unverified')throw new HttpError(409,'CREDIT_ALREADY_REVIEWED');
    if(credit.entered_by===user)throw new HttpError(403,'SELF_APPROVAL');
    const original=sql.query('SELECT * FROM commerce_costs WHERE id=?1',[credit.original_cost_id]).rows[0];
    if(!original||original.status!=='verified'||original.checkout_mode!==credit.checkout_mode)throw new HttpError(409,'ORIGINAL_COST_CHANGED');
    const approved=sql.query("SELECT COALESCE(SUM(amount_minor),0) n FROM commerce_cost_credits WHERE original_cost_id=?1 AND status='verified'",[original.id]).rows[0].n;
    if(approved+credit.amount_minor>original.amount_minor)throw new HttpError(409,'CREDIT_EXCEEDS_ORIGINAL_COST');
    let effectiveOn:string|null=null;
    if(decision==='verified'){
      const today=sql.query("SELECT date('now') today").rows[0].today;
      const base=original.effective_on>today?original.effective_on:today;
      let candidate=base;
      // A later noncontiguous closed statement cannot skip an open month.
      for(let i=0;i<120;i++){
        const closed=sql.query("SELECT MAX(period_end) last_end FROM settlement_statements WHERE status IN ('approved','paid') AND period_start<=?1 AND period_end>=?1",[candidate]).rows[0].last_end;
        if(!closed)break;
        candidate=sql.query("SELECT date(?1,'+1 day') next",[closed]).rows[0].next;
        if(i===119)throw new HttpError(409,'CREDIT_EFFECTIVE_DATE_UNRESOLVED');
      }
      effectiveOn=candidate;
    }
    sql.query('UPDATE commerce_cost_credits SET status=?2,verified_by=?3,verified_at=CURRENT_TIMESTAMP,effective_on=?4 WHERE id=?1',[creditId,decision,user,effectiveOn]);
    sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),a.key,'finance.cost_credit.verify',creditId,{decision,originalCostId:credit.original_cost_id,effectiveOn}]);
    return {id:creditId,status:decision,effectiveOn};
  });
}
export function createPolicy(a:Actor,input:Record<string,unknown>){
  const user=requireFinance(a,'finance_approver');
  const effectiveFrom=date(input.effectiveFrom),feeBps=integer(input.feeBps,0,10000),minimum=integer(input.minimumFeeMinor,0,10_000_000),reserveBps=integer(input.reserveBps,0,10000),evidenceRef=text(input.evidenceRef);
  if(reserveBps!==0)throw new HttpError(422,'RESERVE_LEDGER_NOT_IMPLEMENTED');
  const mode=input.feeMode;if(mode!=='additive'&&mode!=='floor')throw new HttpError(422,'INVALID_FEE_MODE');
  const basis=input.feeBasis===undefined?'net_after_costs_v1':input.feeBasis;if(basis!=='net_after_costs_v1'&&basis!=='net_product_sales_v1')throw new HttpError(422,'INVALID_FEE_BASIS');
  if(basis==='net_product_sales_v1'&&effectiveFrom.slice(8)!=='01')throw new HttpError(422,'POLICY_MONTH_START_REQUIRED');
  const policyId=id('pol');
  if(db().query('SELECT 1 FROM settlement_policies WHERE effective_from=?1',[effectiveFrom]).rowCount)throw new HttpError(409,'POLICY_DATE_EXISTS');
  if(basis==='net_product_sales_v1'&&db().query("SELECT 1 FROM settlement_statements WHERE status IN ('approved','paid') AND period_end>=?1 LIMIT 1",[effectiveFrom]).rowCount)throw new HttpError(409,'POLICY_OVERLAPS_APPROVED_PERIOD');
  db().query('INSERT INTO settlement_policies(id,effective_from,fee_bps,minimum_fee_minor,fee_mode,reserve_bps,approved_by,evidence_ref,fee_basis) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)',[policyId,effectiveFrom,feeBps,minimum,mode,reserveBps,user,evidenceRef,basis]);
  return {id:policyId};
}

export type SettlementMath={salesMinor:number;refundsMinor:number;netSalesMinor:number;verifiedCostsMinor:number;feeBaseMinor:number;adminFeeMinor:number;reserveMinor:number;payableMinor:number;productSalesMinor?:number;productRefundsMinor?:number;buyerShippingCollectedMinor?:number};
export function settlementMath(sales:number,refunds:number,costs:number,policy:{fee_bps:number;minimum_fee_minor:number;fee_mode:'additive'|'floor';reserve_bps:number;fee_basis?:FeeBasis},buyerShippingCollected=0):SettlementMath{
  if(policy.reserve_bps!==0)throw new HttpError(409,'RESERVE_LEDGER_NOT_IMPLEMENTED');
  const basis=policy.fee_basis||'net_after_costs_v1';
  if(basis!=='net_after_costs_v1'&&basis!=='net_product_sales_v1')throw new HttpError(422,'INVALID_FEE_BASIS');
  const netSales=sales+refunds,base=Math.max(0,basis==='net_product_sales_v1'?netSales:netSales-costs);
  const percentage=basis==='net_product_sales_v1'?Math.round(base*policy.fee_bps/10000):Math.ceil(base*policy.fee_bps/10000);
  const fee=policy.fee_mode==='additive'?policy.minimum_fee_minor+percentage:Math.max(policy.minimum_fee_minor,percentage);
  const reserve=0;
  const result: SettlementMath={salesMinor:sales,refundsMinor:refunds,netSalesMinor:netSales,verifiedCostsMinor:costs,feeBaseMinor:base,adminFeeMinor:fee,reserveMinor:reserve,payableMinor:netSales+buyerShippingCollected-costs-fee-reserve};
  if(basis==='net_product_sales_v1')Object.assign(result,{productSalesMinor:sales,productRefundsMinor:refunds,buyerShippingCollectedMinor:buyerShippingCollected});
  return result;
}
function webhookMode(sql:Sql,payload:any):'live'|'shopify_test'|'unknown'{
  const attribute=Array.isArray(payload?.note_attributes)?payload.note_attributes.find((v:any)=>v?.name==='rg_commerce_checkout_id')?.value:null;
  if(typeof attribute==='string'&&/^chk_[0-9a-f-]{36}$/i.test(attribute))return sql.query('SELECT checkout_mode FROM checkout_attempts WHERE id=?1',[attribute]).rows[0]?.checkout_mode||'unknown';
  if(typeof attribute==='string'&&/^mcc_[0-9a-f-]{36}$/i.test(attribute))return sql.query('SELECT 1 FROM member_contribution_checkouts WHERE id=?1',[attribute]).rowCount?'shopify_test':'unknown';
  const numeric=String(payload?.order_id??payload?.id??'');
  if(!/^[1-9][0-9]{0,19}$/.test(numeric))return 'unknown';
  const orderId=`gid://shopify/Order/${numeric}`;
  const attempt=sql.query('SELECT checkout_mode FROM checkout_attempts WHERE shopify_order_id=?1',[orderId]).rows[0];
  if(attempt)return attempt.checkout_mode;
  return sql.query('SELECT 1 FROM member_contribution_checkouts WHERE shopify_order_id=?1',[orderId]).rowCount?'shopify_test':'unknown';
}
function periodSnapshot(sql:Sql,start:string,end:string,policy:any){
  if(!policy||policy.reserve_bps!==0)throw new HttpError(409,'RESERVE_LEDGER_NOT_IMPLEMENTED');
  if(sql.query('SELECT 1 FROM settlement_policies WHERE effective_from>?1 AND effective_from<=?2 LIMIT 1',[start,end]).rowCount)throw new HttpError(409,'POLICY_PERIOD_BOUNDARY');
  const events=sql.query("SELECT e.id,e.checkout_id,e.kind,e.amount_minor,e.source_key FROM commerce_financial_events e JOIN checkout_attempts c ON c.id=e.checkout_id AND c.checkout_mode='live' WHERE date(e.created_at)>=?1 AND date(e.created_at)<=?2 ORDER BY e.created_at,e.id",[start,end]).rows;
  const costs=sql.query("SELECT id,checkout_id,category,amount_minor,status FROM commerce_costs WHERE status='verified' AND checkout_mode='live' AND effective_on>=?1 AND effective_on<=?2 ORDER BY created_at,id",[start,end]).rows;
  const credits=sql.query("SELECT id,original_cost_id,amount_minor FROM commerce_cost_credits WHERE status='verified' AND checkout_mode='live' AND effective_on>=?1 AND effective_on<=?2 ORDER BY created_at,id",[start,end]).rows;
  const sale=events.filter(e=>e.kind==='sale').reduce((s,e)=>s+e.amount_minor,0);
  const refunds=events.filter(e=>e.kind==='refund').reduce((s,e)=>s+e.amount_minor,0);
  const buyerShippingCollected=events.filter(e=>e.kind==='buyer_shipping_collected').reduce((s,e)=>s+e.amount_minor,0);
  const buyerShippingRefunded=events.filter(e=>e.kind==='buyer_shipping_refunded').reduce((s,e)=>s+e.amount_minor,0);
  const buyerShipping=buyerShippingCollected+buyerShippingRefunded;
  const verifiedCosts=costs.reduce((s,c)=>s+c.amount_minor,0)-credits.reduce((s,c)=>s+c.amount_minor,0);
  const exceptions:any[]=[];
  if(sql.query("SELECT 1 FROM commerce_financial_events e LEFT JOIN checkout_attempts c ON c.id=e.checkout_id WHERE date(e.created_at)>=?1 AND date(e.created_at)<=?2 AND (c.checkout_mode IS NULL OR c.checkout_mode='unknown') LIMIT 1",[start,end]).rowCount)exceptions.push({code:'UNCLASSIFIED_CHECKOUT_EVENT'});
  if(sql.query("SELECT 1 FROM commerce_costs WHERE checkout_mode='unknown' AND (effective_on>=?1 AND effective_on<=?2 OR effective_on IS NULL AND date(created_at)>=?1 AND date(created_at)<=?2) LIMIT 1",[start,end]).rowCount)exceptions.push({code:'UNCLASSIFIED_COST'});
  for(const refund of events.filter(e=>e.kind==='refund'&&e.checkout_id)){
    const priorSale=sql.query("SELECT id,date(created_at) sale_date FROM commerce_financial_events WHERE checkout_id=?1 AND kind='sale' AND date(created_at)<?2 ORDER BY created_at LIMIT 1",[refund.checkout_id,start]).rows[0];
    if(priorSale)exceptions.push({checkoutId:refund.checkout_id,code:'CROSS_PERIOD_REFUND_FEE_CREDIT_REVIEW'});
  }
  const checkoutIds=new Set(events.map(e=>e.checkout_id).filter(Boolean));
  for(const checkoutId of checkoutIds){
    const checkout=sql.query('SELECT status,checkout_mode,product_kind,supplier_status,shopify_cancelled_at FROM checkout_attempts WHERE id=?1',[checkoutId]).rows[0];
    if(checkout?.checkout_mode!=='live')exceptions.push({checkoutId,code:'NON_LIVE_CHECKOUT'});
    if(checkout?.status==='needs_review')exceptions.push({checkoutId,code:'CHECKOUT_NEEDS_REVIEW'});
    if(checkout?.shopify_cancelled_at&&checkout.status==='paid')exceptions.push({checkoutId,code:'CANCELLED_ORDER_NEEDS_REVIEW'});
    const fee=sql.query("SELECT 1 FROM commerce_costs WHERE checkout_id=?1 AND category='payment_fee' AND status='verified'",[checkoutId]);
    if(!fee.rowCount)exceptions.push({checkoutId,code:'PAYMENT_FEE_MISSING'});
    const pendingCost=sql.query("SELECT 1 FROM commerce_costs WHERE checkout_id=?1 AND status='unverified'",[checkoutId]);
    if(pendingCost.rowCount)exceptions.push({checkoutId,code:'COST_UNVERIFIED'});
    if(checkout?.product_kind==='physical'){
      for(const category of ['production','shipping'])if(!sql.query("SELECT 1 FROM commerce_costs WHERE checkout_id=?1 AND checkout_mode='live' AND category=?2 AND status='verified'",[checkoutId,category]).rowCount)exceptions.push({checkoutId,code:`${category.toUpperCase()}_COST_MISSING`});
      if(['unsubmitted','failed','cancelled'].includes(checkout.supplier_status))exceptions.push({checkoutId,code:'SUPPLIER_ROUTE_NEEDS_REVIEW'});
    }
  }
  if(sql.query("SELECT 1 FROM commerce_costs WHERE checkout_id IS NULL AND checkout_mode='live' AND status='unverified' AND date(created_at)>=?1 AND date(created_at)<=?2 LIMIT 1",[start,end]).rowCount)exceptions.push({code:'STORE_COST_UNVERIFIED'});
  if(sql.query("SELECT 1 FROM commerce_cost_credits WHERE status='unverified' AND checkout_mode='live' AND date(created_at)>=?1 AND date(created_at)<=?2 LIMIT 1",[start,end]).rowCount)exceptions.push({code:'COST_CREDIT_UNVERIFIED'});
  for(const webhook of sql.query("SELECT delivery_id,payload FROM shopify_webhook_inbox WHERE status='needs_review' AND date(received_at)>=?1 AND date(received_at)<=?2",[start,end]).rows){if(webhookMode(sql,webhook.payload)!=='shopify_test')exceptions.push({webhookId:webhook.delivery_id,code:'WEBHOOK_NEEDS_REVIEW'});}
  const totals=settlementMath(sale,refunds,verifiedCosts,policy,policy.fee_basis==='net_product_sales_v1'?buyerShipping:0);
  if(policy.fee_basis==='net_product_sales_v1')Object.assign(totals,{buyerShippingRefundedMinor:buyerShippingRefunded});
  if(totals.payableMinor<0)exceptions.push({code:'NEGATIVE_SETTLEMENT_REQUIRES_FUNDING'});
  return {periodStart:start,periodEnd:end,policyId:policy.id,eventIds:events.map(e=>e.id),costIds:costs.map(c=>c.id),creditIds:credits.map(c=>c.id),totals,exceptions};
}
export function prepareStatement(a:Actor,input:Record<string,unknown>){
  const user=requireFinancePreparer(a,true);const start=date(input.periodStart),end=date(input.periodEnd);
  if(start>end)throw new HttpError(422,'INVALID_PERIOD');
  return tx(sql=>{
    const policy=sql.query('SELECT * FROM settlement_policies WHERE effective_from<=?1 ORDER BY effective_from DESC LIMIT 1',[start]).rows[0];
    if(!policy)throw new HttpError(409,'SETTLEMENT_POLICY_MISSING');
    if(policy.fee_basis==='net_product_sales_v1'&&(start.slice(8)!=='01'||end!==new Date(Date.UTC(Number(start.slice(0,4)),Number(start.slice(5,7)),0)).toISOString().slice(0,10)))throw new HttpError(422,'FULL_MONTH_REQUIRED');
    const snapshot=periodSnapshot(sql,start,end,policy);
    const version=(sql.query('SELECT MAX(version) n FROM settlement_statements WHERE period_start=?1 AND period_end=?2',[start,end]).rows[0]?.n||0)+1;
    const statementId=id('stm');
    sql.query("INSERT INTO settlement_statements(id,period_start,period_end,policy_id,version,snapshot,prepared_by) VALUES(?1,?2,?3,?4,?5,?6,?7)",[statementId,start,end,policy.id,version,snapshot,user]);
    return {id:statementId,version,status:'draft',snapshot};
  });
}
export function approveStatement(a:Actor,statementId:string){
  const user=requireFinance(a,'finance_approver');
  return tx(sql=>{
    const row=sql.query('SELECT * FROM settlement_statements WHERE id=?1',[statementId]).rows[0];
    if(!row)throw new HttpError(404,'NOT_FOUND');if(row.status!=='draft')throw new HttpError(409,'STATEMENT_NOT_DRAFT');
    if(row.prepared_by===user)throw new HttpError(403,'SELF_APPROVAL');
    const policy=sql.query('SELECT * FROM settlement_policies WHERE id=?1',[row.policy_id]).rows[0];
    const current=periodSnapshot(sql,row.period_start,row.period_end,policy);
    if(JSON.stringify(current)!==JSON.stringify(row.snapshot))throw new HttpError(409,'STATEMENT_STALE');
    if(current.exceptions.length)throw new HttpError(409,'STATEMENT_HAS_EXCEPTIONS');
    if(sql.query("SELECT 1 FROM settlement_statements WHERE period_start<=?2 AND period_end>=?1 AND status IN ('approved','paid')",[row.period_start,row.period_end]).rowCount)throw new HttpError(409,'PERIOD_ALREADY_APPROVED');
    sql.query("UPDATE settlement_statements SET status='approved',approved_by=?2,approved_at=CURRENT_TIMESTAMP WHERE id=?1",[statementId,user]);
    return {id:statementId,status:'approved'};
  });
}
function assertLiveStatement(sql:Sql,snapshot:any){
  if(!Array.isArray(snapshot?.eventIds))throw new HttpError(409,'NON_LIVE_CHECKOUT');
  for(const eventId of snapshot.eventIds){
    const row=sql.query("SELECT COALESCE(c.checkout_mode,'unknown') checkout_mode FROM commerce_financial_events e LEFT JOIN checkout_attempts c ON c.id=e.checkout_id WHERE e.id=?1",[eventId]).rows[0];
    if(!row||row.checkout_mode!=='live')throw new HttpError(409,'NON_LIVE_CHECKOUT');
  }
  if(snapshot.creditIds!==undefined&&!Array.isArray(snapshot.creditIds))throw new HttpError(409,'UNCLASSIFIED_COST');
  for(const creditId of snapshot.creditIds||[])if(sql.query("SELECT 1 FROM commerce_cost_credits WHERE id=?1 AND checkout_mode='live' AND status='verified'",[creditId]).rowCount!==1)throw new HttpError(409,'UNCLASSIFIED_COST');
}
export function recordSettlementTransfer(a:Actor,statementId:string,paymentRef:string){
  const user=requireFinance(a,'finance_preparer');const ref=text(paymentRef);
  return tx(sql=>{
    const row=sql.query('SELECT status,prepared_by,approved_by,snapshot,policy_id FROM settlement_statements WHERE id=?1',[statementId]).rows[0];
    if(!row)throw new HttpError(404,'NOT_FOUND');if(row.status!=='approved')throw new HttpError(409,'STATEMENT_NOT_APPROVED');
    assertLiveStatement(sql,row.snapshot);
    if(row.snapshot?.totals?.reserveMinor!==0||sql.query('SELECT reserve_bps FROM settlement_policies WHERE id=?1',[row.policy_id]).rows[0]?.reserve_bps!==0)throw new HttpError(409,'RESERVE_LEDGER_NOT_IMPLEMENTED');
    if(row.approved_by===user)throw new HttpError(403,'SELF_PAYMENT_RECORD');
    sql.query("UPDATE settlement_statements SET status='paid',payment_ref=?2,paid_at=CURRENT_TIMESTAMP WHERE id=?1",[statementId,ref]);
    return {id:statementId,status:'paid',paymentRef:ref};
  });
}
export function allocateCreator(a:Actor,input:Record<string,unknown>){
  const user=requireFinance(a,'guild_finance');const settlementId=text(input.statementId,100),creatorRef=text(input.creatorRef,150),amount=integer(input.amountMinor,0,100_000_000),evidenceRef=text(input.evidenceRef);
  return tx(sql=>{
    const statement=sql.query("SELECT status,snapshot FROM settlement_statements WHERE id=?1",[settlementId]).rows[0];if(!statement||statement.status!=='paid')throw new HttpError(409,'SETTLEMENT_NOT_PAID');
    assertLiveStatement(sql,statement.snapshot);
    if(statement.snapshot?.totals?.reserveMinor!==0)throw new HttpError(409,'RESERVE_LEDGER_NOT_IMPLEMENTED');
    const allocated=sql.query("SELECT COALESCE(SUM(amount_minor),0) n FROM creator_allocations WHERE settlement_id=?1 AND status!='void'",[settlementId]).rows[0].n;
    if(allocated+amount>statement.snapshot.totals.payableMinor)throw new HttpError(409,'CREATOR_ALLOCATION_EXCEEDS_SETTLEMENT');
    const allocationId=id('alc');sql.query('INSERT INTO creator_allocations(id,settlement_id,creator_ref,amount_minor,evidence_ref,entered_by) VALUES(?1,?2,?3,?4,?5,?6)',[allocationId,settlementId,creatorRef,amount,evidenceRef,user]);
    return {id:allocationId,status:'proposed'};
  });
}
export function approveCreatorAllocation(a:Actor,allocationId:string){
  const user=requireFinance(a,'guild_finance_approver');
  return tx(sql=>{
    const row=sql.query('SELECT status,entered_by FROM creator_allocations WHERE id=?1',[allocationId]).rows[0];if(!row)throw new HttpError(404,'NOT_FOUND');
    if(row.status!=='proposed')throw new HttpError(409,'ALLOCATION_NOT_PROPOSED');
    const snapshot=sql.query('SELECT s.snapshot FROM settlement_statements s JOIN creator_allocations a ON a.settlement_id=s.id WHERE a.id=?1',[allocationId]).rows[0]?.snapshot;assertLiveStatement(sql,snapshot);if(row.entered_by===user)throw new HttpError(403,'SELF_APPROVAL');
    sql.query("UPDATE creator_allocations SET status='approved',approved_by=?2 WHERE id=?1",[allocationId,user]);return {id:allocationId,status:'approved'};
  });
}
export function recordCreatorPayment(a:Actor,allocationId:string,paymentRef:string){
  const user=requireFinance(a,'guild_finance'),ref=text(paymentRef);
  return tx(sql=>{
    const row=sql.query('SELECT status,approved_by FROM creator_allocations WHERE id=?1',[allocationId]).rows[0];if(!row)throw new HttpError(404,'NOT_FOUND');
    if(row.status!=='approved')throw new HttpError(409,'ALLOCATION_NOT_APPROVED');
    const snapshot=sql.query('SELECT s.snapshot FROM settlement_statements s JOIN creator_allocations a ON a.settlement_id=s.id WHERE a.id=?1',[allocationId]).rows[0]?.snapshot;assertLiveStatement(sql,snapshot);if(row.approved_by===user)throw new HttpError(403,'SELF_PAYMENT_RECORD');
    sql.query("UPDATE creator_allocations SET status='paid',payment_ref=?2 WHERE id=?1",[allocationId,ref]);return {id:allocationId,status:'paid'};
  });
}
function csv(cols:string[],rows:Record<string,unknown>[]):string{
  const quote=(value:unknown)=>{
    const raw=String(value??'');
    // Spreadsheet applications may ignore leading whitespace and controls before a formula.
    const safe=typeof value==='number'||!(/^[\u0000-\u0020\uFEFF]*[=+\-@]/u.test(raw))?raw:`'${raw}`;
    return `"${safe.replaceAll('"','""')}"`;
  };
  return [cols.join(','),...rows.map(row=>cols.map(col=>quote(row[col])).join(','))].join('\r\n')+'\r\n';
}
function requireOdyssyFinance(a:Actor){anyFinance(a);if(!odyssyFinance(a))throw new HttpError(403,'FINANCE_ROLE_REQUIRED');}

export function financeMemberContributionsCsv(a:Actor){
  requireOdyssyFinance(a);
  const cols=['commerce_checkout_id','shopify_order_id','checkout_period','captured_at','capture_verified_at','payment_method','currency','contribution_minor','tax_minor','captured_total_minor','refunded_contribution_minor','refunded_tax_minor','refunded_total_minor','net_collected_minor','payment_status','settlement_status','settled_at','settlement_reference'];
  const rows=db().query("SELECT id,shopify_order_id,period_key,captured_at,capture_verified_at,amount_minor,tax_minor,refunded_subtotal_minor,refunded_tax_minor,status FROM member_contribution_checkouts WHERE environment='shopify_live' AND card_capture_verified=1 AND captured_at IS NOT NULL AND capture_verified_at IS NOT NULL AND shopify_order_id IS NOT NULL AND status IN ('captured','refunded','disputed','needs_review') ORDER BY captured_at,id").rows.map(row=>({
    commerce_checkout_id:row.id,shopify_order_id:row.shopify_order_id,checkout_period:row.period_key,captured_at:row.captured_at,capture_verified_at:row.capture_verified_at,payment_method:'card',currency:'USD',contribution_minor:row.amount_minor,tax_minor:row.tax_minor,captured_total_minor:row.amount_minor+row.tax_minor,refunded_contribution_minor:row.refunded_subtotal_minor,refunded_tax_minor:row.refunded_tax_minor,refunded_total_minor:row.refunded_subtotal_minor+row.refunded_tax_minor,net_collected_minor:row.amount_minor+row.tax_minor-row.refunded_subtotal_minor-row.refunded_tax_minor,payment_status:row.status,settlement_status:'not_recorded_in_commerce',settled_at:'',settlement_reference:''
  }));
  return csv(cols,rows);
}

export function financeCsv(a:Actor){
  anyFinance(a);
  if(!odyssyFinance(a)){
    const cols=['statement_id','period_start','period_end','status','net_sales_minor','product_sales_minor','product_refunds_minor','buyer_shipping_collected_minor','fee_base_minor','verified_costs_minor','admin_fee_minor','reserve_minor','payable_minor','payment_ref','currency'];
    const rows=db().query("SELECT id,period_start,period_end,status,snapshot,payment_ref FROM settlement_statements WHERE status IN ('approved','paid') ORDER BY period_end,id").rows.map(row=>({statement_id:row.id,period_start:row.period_start,period_end:row.period_end,status:row.status,net_sales_minor:row.snapshot.totals.netSalesMinor,product_sales_minor:row.snapshot.totals.productSalesMinor,product_refunds_minor:row.snapshot.totals.productRefundsMinor,buyer_shipping_collected_minor:row.snapshot.totals.buyerShippingCollectedMinor,fee_base_minor:row.snapshot.totals.feeBaseMinor,verified_costs_minor:row.snapshot.totals.verifiedCostsMinor,admin_fee_minor:row.snapshot.totals.adminFeeMinor,reserve_minor:row.snapshot.totals.reserveMinor,payable_minor:row.snapshot.totals.payableMinor,payment_ref:row.payment_ref,currency:'USD'}));
    return csv(cols,rows);
  }
  const rows=db().query("SELECT e.id,e.checkout_id,e.kind,e.amount_minor,e.currency,e.source,e.source_key,e.created_at,COALESCE(c.checkout_mode,'unknown') checkout_mode FROM commerce_financial_events e LEFT JOIN checkout_attempts c ON c.id=e.checkout_id ORDER BY e.created_at,e.id").rows;
  const cols=['id','checkout_id','kind','amount_minor','currency','source','source_key','created_at','checkout_mode'];
  return csv(cols,rows);
}

export function financeCostsCsv(a:Actor){
  requireOdyssyFinance(a);
  const cols=['id','checkout_id','checkout_mode','category','amount_minor','currency','status','evidence_ref','entered_by','verified_by','effective_on','created_at','verified_at'];
  const rows=db().query("SELECT x.id,x.checkout_id,x.checkout_mode,x.category,x.amount_minor,x.currency,x.status,x.evidence_ref,x.entered_by,x.verified_by,x.effective_on,x.created_at,x.verified_at FROM commerce_costs x ORDER BY x.created_at,x.id").rows;
  return csv(cols,rows);
}
export function financeCostCreditsCsv(a:Actor){
  requireOdyssyFinance(a);
  const cols=['id','source_key','original_cost_id','checkout_mode','amount_minor','currency','status','evidence_ref','entered_by','verified_by','effective_on','created_at','verified_at'];
  return csv(cols,db().query('SELECT id,source_key,original_cost_id,checkout_mode,amount_minor,currency,status,evidence_ref,entered_by,verified_by,effective_on,created_at,verified_at FROM commerce_cost_credits ORDER BY created_at,id').rows);
}

export function financeExceptionsCsv(a:Actor){
  requireOdyssyFinance(a);
  const cols=['code','checkout_id','webhook_id'];
  const rows=financeExceptions().sort((left,right)=>cols.map(col=>String(left[col]??'')).join('\0').localeCompare(cols.map(col=>String(right[col]??'')).join('\0')));
  return csv(cols,rows);
}

export function financePoliciesCsv(a:Actor){
  requireOdyssyFinance(a);
  const cols=['id','effective_from','fee_bps','minimum_fee_minor','currency','fee_mode','fee_basis','reserve_bps','approved_by','evidence_ref','created_at'];
  const rows=db().query('SELECT id,effective_from,fee_bps,minimum_fee_minor,fee_mode,fee_basis,reserve_bps,approved_by,evidence_ref,created_at FROM settlement_policies ORDER BY effective_from,id').rows;
  return csv(cols,rows.map(row=>({...row,currency:'USD'})));
}

export function financeStatementsCsv(a:Actor){
  anyFinance(a);
  const odyssy=odyssyFinance(a);
  const cols=['id','period_start','period_end','version','status','net_sales_minor','product_sales_minor','product_refunds_minor','buyer_shipping_collected_minor','fee_base_minor','verified_costs_minor','admin_fee_minor','reserve_minor','payable_minor','currency','payment_ref',...(odyssy?['policy_id','prepared_by','approved_by','approved_at','paid_at','created_at']:[])];
  const rows=db().query(odyssy?'SELECT id,period_start,period_end,version,status,snapshot,payment_ref,policy_id,prepared_by,approved_by,approved_at,paid_at,created_at FROM settlement_statements ORDER BY period_end,version,id':"SELECT id,period_start,period_end,version,status,snapshot,payment_ref FROM settlement_statements WHERE status IN ('approved','paid') ORDER BY period_end,version,id").rows.map(row=>{
    const totals=row.snapshot?.totals??{};
    return {id:row.id,period_start:row.period_start,period_end:row.period_end,version:row.version,status:row.status,net_sales_minor:totals.netSalesMinor,product_sales_minor:totals.productSalesMinor,product_refunds_minor:totals.productRefundsMinor,buyer_shipping_collected_minor:totals.buyerShippingCollectedMinor,fee_base_minor:totals.feeBaseMinor,verified_costs_minor:totals.verifiedCostsMinor,admin_fee_minor:totals.adminFeeMinor,reserve_minor:totals.reserveMinor,payable_minor:totals.payableMinor,currency:'USD',payment_ref:row.payment_ref,...(odyssy?{policy_id:row.policy_id,prepared_by:row.prepared_by,approved_by:row.approved_by,approved_at:row.approved_at,paid_at:row.paid_at,created_at:row.created_at}:{})};
  });
  return csv(cols,rows);
}

export function financeCollectibleGasCsv(a:Actor){
 requireOdyssyFinance(a);
 const cols=['public_receipt_id','checkout_id','checkout_mode','status','transaction_hash','chain_id','gas_used','effective_gas_price_wei','fee_wei','created_at'];
 const rows=db().query('SELECT r.public_id public_receipt_id,r.checkout_id,c.checkout_mode,t.status,t.tx_hash transaction_hash,t.chain_id,t.gas_used,t.effective_gas_price effective_gas_price_wei,t.fee_wei,t.created_at FROM collectible_transactions t JOIN collectible_receipts r ON r.id=t.receipt_id JOIN checkout_attempts c ON c.id=r.checkout_id ORDER BY t.created_at,t.id').rows;
 return csv(cols,rows);
}
