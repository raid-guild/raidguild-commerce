import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { settlementMath } from '../src/lib/finance';

describe('physical migration',()=>{
  it('preserves populated PDF checkout foreign keys and grants',()=>{
    const sql=new Database(':memory:');
    sql.pragma('foreign_keys = ON');
    for(const version of ['001_sqlite.sql','002_pricing.sql','003_checkout_ledger.sql'])sql.exec(readFileSync(new URL(`../sql/${version}`,import.meta.url),'utf8'));
    sql.prepare("INSERT INTO users(id,display_name) VALUES('u1','Buyer')").run();
    sql.prepare("INSERT INTO price_quotes(id,actor_key,user_id,product_id,currency,base_minor,discount_bps,final_minor,status,snapshot,expires_at) VALUES('q1','user:u1','u1','rg:digital:field-guide-pdf','USD',500,0,500,'ready_paid','{}',datetime('now','+1 day'))").run();
    sql.prepare("INSERT INTO checkout_attempts(id,quote_id,actor_key,user_id,email,product_id,asset_sha256,variant_id,amount_minor,currency) VALUES('c1','q1','user:u1','u1','buyer@example.com','rg:digital:field-guide-pdf','sha','gid://shopify/ProductVariant/1',500,'USD')").run();
    sql.prepare("INSERT INTO paid_digital_grants(id,checkout_id,user_id,product_id,asset_sha256) VALUES('g1','c1','u1','rg:digital:field-guide-pdf','sha')").run();
    sql.prepare("INSERT INTO purchase_claims(token_hash,checkout_id,expires_at) VALUES('claim','c1',datetime('now','+1 day'))").run();
    sql.prepare("INSERT INTO commerce_financial_events(id,source_key,checkout_id,kind,amount_minor,currency,source) VALUES('e1','sale:1','c1','sale',500,'USD','shopify')").run();
    sql.exec(readFileSync(new URL('../sql/004_physical_test_checkout.sql',import.meta.url),'utf8'));
    expect(sql.pragma('foreign_key_check')).toEqual([]);
    expect(sql.prepare("SELECT product_kind,checkout_mode FROM checkout_attempts WHERE id='c1'").get()).toEqual({product_kind:'digital',checkout_mode:'unknown'});
    expect(sql.prepare("SELECT checkout_id FROM paid_digital_grants WHERE id='g1'").get()).toEqual({checkout_id:'c1'});
    expect(sql.prepare("SELECT checkout_id FROM purchase_claims WHERE token_hash='claim'").get()).toEqual({checkout_id:'c1'});
    sql.prepare("INSERT INTO settlement_policies(id,effective_from,fee_bps,minimum_fee_minor,fee_mode,reserve_bps,approved_by,evidence_ref) VALUES('pol-old','2026-01-01',300,50,'floor',0,'u1','original-agreement')").run();
    sql.exec(readFileSync(new URL('../sql/005_settlement_fee_basis.sql',import.meta.url),'utf8'));
    const policy=sql.prepare("SELECT * FROM settlement_policies WHERE id='pol-old'").get() as any;
    expect(policy).toMatchObject({fee_basis:'net_after_costs_v1',fee_bps:300,minimum_fee_minor:50,fee_mode:'floor',evidence_ref:'original-agreement',approved_by:'u1'});
    expect(settlementMath(10000,0,6000,policy).adminFeeMinor).toBe(120);
    expect(sql.pragma('integrity_check')).toEqual([{integrity_check:'ok'}]);
    expect(sql.pragma('foreign_key_check')).toEqual([]);
    sql.close();
  });
});
