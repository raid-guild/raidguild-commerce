import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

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
    sql.close();
  });
});
