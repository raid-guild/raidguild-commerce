import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { db } from '../src/lib/db';
import { financeCostCreditsCsv, financeCostsCsv, financeCsv, financeExceptionsCsv, financeMemberContributionsCsv, financePoliciesCsv, financeStatementsCsv } from '../src/lib/finance';
import { createSession, hash } from '../src/lib/security';
import { GET as apiGet } from '../src/app/api/v1/[...path]/route';
import type { Actor } from '../src/lib/security';

const prefix=`csv-${randomUUID()}`;
const preparer:Actor={kind:'user',key:`${prefix}-preparer`,userId:`${prefix}-preparer`,roles:['finance_preparer'],scopes:[]};
const approver:Actor={kind:'user',key:`${prefix}-approver`,userId:`${prefix}-approver`,roles:['finance_approver'],scopes:[]};
const guild:Actor={kind:'user',key:`${prefix}-guild`,userId:`${prefix}-guild`,roles:['guild_finance'],scopes:[]};
const guildApprover:Actor={kind:'user',key:`${prefix}-guild-approver`,userId:`${prefix}-guild-approver`,roles:['guild_finance_approver'],scopes:[]};
const agent=(userId:string,scopes:string[]):Actor=>({kind:'agent',key:`${prefix}-agent`,userId,roles:[],scopes});
const snapshot=(totals:Record<string,number>)=>({totals,exceptions:[],privateEvidence:'must-not-export'});
const totals={netSalesMinor:1000,productSalesMinor:1100,productRefundsMinor:-100,buyerShippingCollectedMinor:200,feeBaseMinor:1000,verifiedCostsMinor:100,adminFeeMinor:30,reserveMinor:0,payableMinor:1070};

beforeEach(()=>db().raw().exec('SAVEPOINT finance_csv_test'));
afterEach(()=>db().raw().exec('ROLLBACK TO finance_csv_test; RELEASE finance_csv_test'));

function statement(id:string,status:string,values:Record<string,number>=totals){
  const policyId=`${prefix}-policy`;
  db().query("INSERT INTO settlement_policies(id,effective_from,fee_bps,minimum_fee_minor,fee_mode,reserve_bps,approved_by,evidence_ref,fee_basis) VALUES(?1,'2035-01-01',300,0,'floor',0,?2,'signed agreement','net_product_sales_v1') ON CONFLICT DO NOTHING",[policyId,approver.userId]);
  db().query('INSERT INTO settlement_statements(id,period_start,period_end,policy_id,version,status,snapshot,prepared_by) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)',[id,'2035-01-01','2035-01-31',policyId,db().query("SELECT COALESCE(MAX(version),0)+1 n FROM settlement_statements WHERE period_start='2035-01-01' AND period_end='2035-01-31'").rows[0].n,status,snapshot(values),preparer.userId]);
}

describe('finance CSV exports',()=>{
  it('returns fixed headers when records are empty and applies the role matrix',()=>{
    expect(financeCostsCsv(preparer).startsWith('id,checkout_id,checkout_mode,category,amount_minor,currency,status,evidence_ref,entered_by,verified_by,effective_on,created_at,verified_at\r\n')).toBe(true);
    expect(financeMemberContributionsCsv(preparer).startsWith('commerce_checkout_id,shopify_order_id,checkout_period,captured_at,capture_verified_at,payment_method,currency,contribution_minor,tax_minor,captured_total_minor,refunded_contribution_minor,refunded_tax_minor,refunded_total_minor,net_collected_minor,payment_status,settlement_status,settled_at,settlement_reference\r\n')).toBe(true);
    expect(financeCostCreditsCsv(preparer).startsWith('id,source_key,original_cost_id,checkout_mode,amount_minor,currency,status,evidence_ref,entered_by,verified_by,effective_on,created_at,verified_at\r\n')).toBe(true);
    expect(financeExceptionsCsv(approver).startsWith('code,checkout_id,webhook_id\r\n')).toBe(true);
    expect(financePoliciesCsv(preparer).startsWith('id,effective_from,fee_bps,minimum_fee_minor,currency,fee_mode,fee_basis,reserve_bps,approved_by,evidence_ref,created_at\r\n')).toBe(true);
    expect(financeStatementsCsv(guild).startsWith('id,period_start,period_end,version,status,net_sales_minor,product_sales_minor,product_refunds_minor,buyer_shipping_collected_minor,fee_base_minor,verified_costs_minor,admin_fee_minor,reserve_minor,payable_minor,currency,payment_ref\r\n')).toBe(true);
    expect(financeStatementsCsv(preparer)).toContain('payment_ref,policy_id,prepared_by,approved_by,approved_at,paid_at,created_at\r\n');
    for(const actor of [guild,guildApprover])for(const exportCsv of [financeCostsCsv,financeCostCreditsCsv,financeExceptionsCsv,financePoliciesCsv,financeMemberContributionsCsv])expect(()=>exportCsv(actor)).toThrowError(expect.objectContaining({code:'FINANCE_ROLE_REQUIRED'}));
    for(const actor of [{kind:'guest',key:'guest',roles:[],scopes:[]},{kind:'user',key:'manager',roles:['manager'],scopes:[]} ] as Actor[])for(const exportCsv of [financeCsv,financeCostsCsv,financeExceptionsCsv,financePoliciesCsv,financeStatementsCsv,financeMemberContributionsCsv])expect(()=>exportCsv(actor)).toThrowError(expect.objectContaining({code:'FINANCE_ROLE_REQUIRED'}));
  });

  it('exports only verified live card captures, including refunded or unsettled orders, without identity data',()=>{
    const insert=(suffix:string,environment:string,card:number,status:string)=>db().query("INSERT INTO member_contribution_checkouts(id,authorization_id,request_hash,portal_issuer,portal_user_id,plan_key,period_key,amount_minor,email,variant_id,product_id,environment,shopify_order_id,status,card_capture_verified,captured_at,capture_verified_at,tax_minor,refunded_subtotal_minor,refunded_tax_minor) VALUES(?1,?2,'hash','issuer','private-portal-user','member','2035-01',2000,'private@example.test','variant','product',?3,?4,?5,?6,'2035-01-20T12:00:00.000Z','2035-01-21T12:00:00.000Z',100,?7,?8)", [`${prefix}-${suffix}`,`${prefix}-auth-${suffix}`,environment,`gid://shopify/Order/${suffix==='card'?1:suffix==='refund'?2:suffix==='test'?3:4}`,status,card,suffix==='refund'?2000:0,suffix==='refund'?100:0]);
    insert('card','shopify_live',1,'captured');
    insert('refund','shopify_live',1,'refunded');
    insert('unknown','shopify_live',0,'captured');
    insert('test','shopify_test',1,'captured');
    const result=financeMemberContributionsCsv(preparer);
    expect(result).toContain(`${prefix}-card`);
    expect(result).toContain(`${prefix}-refund`);
    expect(result).not.toContain(`${prefix}-unknown`);
    expect(result).not.toContain(`${prefix}-test`);
    expect(result).toContain('"not_recorded_in_commerce","",""');
    expect(result).toContain('"2100","2000","100","2100","0","refunded"');
    expect(result).not.toContain('private-portal-user');
    expect(result).not.toContain('private@example.test');
    expect(result.split('\r\n').length).toBe(4);
  });

  it('exports every saved record with quoted text and numeric negative amounts',()=>{
    const evidence=' \t=HYPERLINK("https://example.test", "x")\ninvoice';
    for(let i=0;i<251;i++)db().query("INSERT INTO commerce_costs(id,source_key,category,amount_minor,currency,evidence_ref,entered_by) VALUES(?1,?1,'other',100,'USD',?2,?3)",[`${prefix}-cost-${i}`,i===250?evidence:'invoice',preparer.userId]);
    for(let i=0;i<251;i++)db().query("INSERT INTO commerce_financial_events(id,source_key,kind,amount_minor,currency,source) VALUES(?1,?1,'refund',-50,'USD','shopify')",[`${prefix}-event-${i}`]);
    for(let i=0;i<101;i++)statement(`${prefix}-statement-${i}`,i%2?'draft':'approved');
    db().query("UPDATE settlement_statements SET approved_by=?2,approved_at='2035-02-01 10:00:00',paid_at='2035-02-02 11:00:00' WHERE id=?1",[`${prefix}-statement-100`,approver.userId]);
    const costs=financeCostsCsv(preparer),events=financeCsv(preparer),statements=financeStatementsCsv(preparer);
    expect(costs).toContain(`${prefix}-cost-250`);
    expect(events).toContain(`${prefix}-event-250`);
    expect(statements).toContain(`${prefix}-statement-100`);
    expect(costs).toContain('"\' \t=HYPERLINK(""https://example.test"", ""x"")\ninvoice"');
    expect(events).toContain('"-50"');
    expect(events).not.toContain('"\'-50"');
    expect(financeExceptionsCsv(preparer)).toContain('COST_UNVERIFIED');
    expect(financePoliciesCsv(preparer)).toContain('"USD"');
    expect(financePoliciesCsv(preparer)).toContain('signed agreement');
    expect(statements).toContain(preparer.userId!);
    expect(statements).toContain(approver.userId!);
    expect(statements).toContain('2035-02-02 11:00:00');
    expect(statements).toContain(`${prefix}-policy`);
    const shared=financeStatementsCsv(guild);
    expect(shared).toContain(`${prefix}-statement-100`);
    expect(shared).not.toContain(`${prefix}-statement-99`);
    expect(shared).not.toContain('privateEvidence');
    expect(shared).not.toContain(preparer.userId!);
    expect(shared).not.toContain(approver.userId!);
    expect(shared).not.toContain('2035-02-02 11:00:00');
    expect(shared).not.toContain(`${prefix}-policy`);
    expect(shared).not.toContain('prepared_by');
    expect(shared).toContain('"-100"');
    expect(financeCsv(guild).startsWith('statement_id,period_start,period_end,status,')).toBe(true);
    expect(financeCsv(guild).split('\r\n')[0].endsWith('payment_ref,currency')).toBe(true);
  });

  it('leaves absent legacy snapshot totals blank and honors scoped agent owner roles',()=>{
    statement(`${prefix}-legacy`,'approved',{netSalesMinor:500,verifiedCostsMinor:30,adminFeeMinor:15,reserveMinor:0,payableMinor:455});
    const row=financeStatementsCsv(guild).split('\r\n').find(line=>line.includes(`${prefix}-legacy`))!;
    expect(row).toContain('"500","","","","","30","15"');
    for(const [actor,allowed] of [[agent(preparer.userId!,['finance:read:odyssy']),true],[agent(guild.userId!,['finance:read:guild']),true],[agent(preparer.userId!,['finance:read:guild']),false],[agent(preparer.userId!,[]),false]] as const){
      if(allowed){db().query('INSERT INTO users(id,display_name) VALUES(?1,?1) ON CONFLICT DO NOTHING',[actor.userId]);db().query('INSERT INTO role_assignments(user_id,role) VALUES(?1,?2) ON CONFLICT DO NOTHING',[actor.userId,actor.userId===guild.userId?'guild_finance':'finance_preparer']);expect(financeStatementsCsv(actor)).toContain(`${prefix}-legacy`);if(actor.userId===guild.userId)expect(()=>financeCostsCsv(actor)).toThrowError(expect.objectContaining({code:'FINANCE_ROLE_REQUIRED'}));else expect(financeCostsCsv(actor)).toContain('checkout_mode');}
      else expect(()=>financeStatementsCsv(actor)).toThrowError(expect.objectContaining({code:'FINANCE_ROLE_REQUIRED'}));
    }
    db().query('DELETE FROM role_assignments WHERE user_id=?1',[preparer.userId]);
    expect(()=>financeCostsCsv(agent(preparer.userId!,['finance:read:odyssy']))).toThrowError(expect.objectContaining({code:'FINANCE_ROLE_REQUIRED'}));
  });

  it('serves authenticated attachments with no-store and denies unauthorized downloads',async()=>{
    db().query('INSERT INTO users(id,display_name) VALUES(?1,?1)',[preparer.userId]);
    db().query("INSERT INTO role_assignments(user_id,role) VALUES(?1,'finance_preparer')",[preparer.userId]);
    const session=createSession(db(),preparer.userId!);
    for(const name of ['events','costs','exceptions','policies','statements','member-contributions']){
      const path=['finance',`${name}.csv`];
      const res=await apiGet(new NextRequest(`http://localhost/api/v1/finance/${name}.csv`,{headers:{cookie:`rg_commerce_session=${session}`}}),{params:Promise.resolve({path})});
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="commerce-${name}.csv"`);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const denied=await apiGet(new NextRequest(`http://localhost/api/v1/finance/${name}.csv`),{params:Promise.resolve({path})});
      expect(denied.status).toBe(403);
    }
  });

  it('enforces scoped Bearer credentials and current owner roles at the GET routes',async()=>{
    statement(`${prefix}-bearer-approved`,'approved');
    statement(`${prefix}-bearer-draft`,'draft');
    for(const [owner,role] of [[preparer,'finance_preparer'],[guild,'guild_finance']] as const){
      db().query('INSERT INTO users(id,display_name) VALUES(?1,?1)',[owner.userId]);
      db().query('INSERT INTO role_assignments(user_id,role) VALUES(?1,?2)',[owner.userId,role]);
    }
    const credentials=[{raw:`${prefix}-odyssy-token`,owner:preparer,scope:'finance:read:odyssy'},{raw:`${prefix}-guild-token`,owner:guild,scope:'finance:read:guild'}];
    for(const credential of credentials)db().query("INSERT INTO agent_credentials(token_hash,name,owner_user_id,scopes,expires_at) VALUES(?1,?2,?3,?4,datetime(CURRENT_TIMESTAMP,'+1 day'))",[hash(credential.raw),credential.raw,credential.owner.userId,[credential.scope]]);
    const get=async(name:string,raw:string)=>apiGet(new NextRequest(`http://localhost/api/v1/finance/${name}.csv`,{headers:{authorization:`Bearer ${raw}`}}),{params:Promise.resolve({path:['finance',`${name}.csv`]})});
    for(const name of ['events','costs','exceptions','policies','statements'])expect((await get(name,credentials[0].raw)).status).toBe(200);
    for(const name of ['costs','exceptions','policies'])expect((await get(name,credentials[1].raw)).status).toBe(403);
    const guildStatements=await get('statements',credentials[1].raw);
    expect(guildStatements.status).toBe(200);
    const shared=await guildStatements.text();
    expect(shared).toContain(`${prefix}-bearer-approved`);
    expect(shared).not.toContain(`${prefix}-bearer-draft`);
    expect(shared).not.toContain(preparer.userId!);
    expect(shared).not.toContain(`${prefix}-policy`);
    expect((await get('events',credentials[1].raw)).status).toBe(200);
    db().query('DELETE FROM role_assignments WHERE user_id=?1',[preparer.userId]);
    expect((await get('statements',credentials[0].raw)).status).toBe(403);
    db().query("INSERT INTO role_assignments(user_id,role) VALUES(?1,'finance_preparer')",[preparer.userId]);
    db().query('UPDATE agent_credentials SET revoked_at=CURRENT_TIMESTAMP WHERE token_hash=?1',[hash(credentials[0].raw)]);
    expect((await get('statements',credentials[0].raw)).status).toBe(401);
  });
});
