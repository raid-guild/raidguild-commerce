import { db, tx } from '../src/lib/db';
import { adminGraphql } from '../src/lib/shopify-admin';
import { canonicalHash, id } from '../src/lib/security';

const args=Object.fromEntries(process.argv.slice(2).map((part,index,list)=>part.startsWith('--')?[part.slice(2),list[index+1]]:[]).filter(x=>x.length===2));
const integer=(key:string,max=10_000_000)=>{const value=args[key];if(!/^\d+$/.test(value||'')||Number(value)>max||!Number.isSafeInteger(Number(value)))throw new Error(`Invalid --${key}`);return Number(value)};
const productId=args['product-id'],variantId=args['variant-id'],mode=args.mode,portalId=args['portal-user-id'];
if(!/^gid:\/\/shopify\/Product\/[1-9]\d+$/.test(productId||'')||!/^gid:\/\/shopify\/ProductVariant\/[1-9]\d+$/.test(variantId||'')||!['shopify_test','live'].includes(mode)||!portalId||!args['evidence-ref']||args['evidence-ref'].length<8||!args['shipping-evidence-ref']||args['shipping-evidence-ref'].length<8||!args['coverage-notes']||args['coverage-notes'].length<12||!args.reason||args.reason.length<8||args['buyer-shipping-verified']!=='true'||!args.source||!args['expires-at']||!process.env.PORTAL_ISSUER){
 console.error('Usage: pnpm pricing:verify-cost -- --product-id GID --variant-id GID --mode shopify_test|live --production-minor N --handling-minor N --payment-fee-bps N --payment-fee-fixed-minor N --shipping-tax-fee-allowance-minor N (live) --evidence-ref REF --shipping-evidence-ref REF --buyer-shipping-verified true --coverage-notes TEXT --reason TEXT --source PROVIDER --expires-at ISO_UTC --portal-user-id ID');process.exit(2);
}
const productionMinor=integer('production-minor'),handlingMinor=integer('handling-minor'),paymentFeeBps=integer('payment-fee-bps',9999),paymentFeeFixedMinor=integer('payment-fee-fixed-minor');
const shippingTaxFeeAllowanceMinor=mode==='live'?integer('shipping-tax-fee-allowance-minor'):0;
if(mode==='live'&&shippingTaxFeeAllowanceMinor===0)throw new Error('Live discount evidence requires a positive conservative shipping/tax fee allowance');
const expires=new Date(args['expires-at']);if(!Number.isFinite(expires.getTime())||expires.getTime()<=Date.now()||expires.getTime()>Date.now()+90*86400000)throw new Error('Cost expiry must be within 90 days');
const user=db().query("SELECT ei.user_id FROM external_identities ei JOIN role_assignments ra ON ra.user_id=ei.user_id AND ra.role='finance_preparer' WHERE ei.issuer=?1 AND ei.portal_user_id=?2",[process.env.PORTAL_ISSUER,portalId]).rows[0];
if(!user)throw new Error('Linked Portal finance preparer required');
const result=await adminGraphql<{node:{id:string;price:string;inventoryItem:{requiresShipping:boolean};product:{id:string;status:string}}|null}>(`query VerifyCostVariant($id: ID!) { node(id:$id) { ... on ProductVariant { id price inventoryItem { requiresShipping } product { id status } } } }`,{id:variantId});
const variant=result.node;
if(!variant||variant.id!==variantId||variant.product?.id!==productId||variant.product.status!=='ACTIVE'||variant.inventoryItem?.requiresShipping!==true||!/^\d+(\.\d{1,2})?$/.test(variant.price))throw new Error('Shopify variant/product mismatch');
const verifiedAt=new Date().toISOString().replace('T',' ').slice(0,19),expiresAt=expires.toISOString().replace('T',' ').slice(0,19);
const evidenceRef=args['evidence-ref'].trim(),shippingEvidenceRef=args['shipping-evidence-ref'].trim(),source=args.source.trim();
const hashFields={productId,variantId,mode,productionMinor,handlingMinor,paymentFeeBps,paymentFeeFixedMinor,buyerShippingVerified:1,source,evidenceRef,shippingEvidenceRef,verifiedBy:user.user_id,verifiedAt,expiresAt};
const verificationHash=canonicalHash(mode==='live'?{...hashFields,shippingTaxFeeAllowanceMinor,coverageNotes:args['coverage-notes']}:hashFields);
tx(sql=>{
 const before=sql.query('SELECT * FROM verified_variant_costs WHERE variant_id=?1 AND checkout_mode=?2',[variantId,mode]).rows[0]||null;
 sql.query("INSERT INTO verified_variant_costs(variant_id,currency,production_minor,handling_minor,payment_fee_bps,payment_fee_fixed_minor,buyer_shipping_verified,source,verified_at,expires_at,product_id,checkout_mode,evidence_ref,shipping_evidence_ref,verified_by,verification_hash,shipping_tax_fee_allowance_minor,coverage_notes) VALUES(?1,'USD',?2,?3,?4,?5,1,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16) ON CONFLICT(variant_id,checkout_mode) DO UPDATE SET production_minor=excluded.production_minor,handling_minor=excluded.handling_minor,payment_fee_bps=excluded.payment_fee_bps,payment_fee_fixed_minor=excluded.payment_fee_fixed_minor,buyer_shipping_verified=1,source=excluded.source,verified_at=excluded.verified_at,expires_at=excluded.expires_at,product_id=excluded.product_id,evidence_ref=excluded.evidence_ref,shipping_evidence_ref=excluded.shipping_evidence_ref,verified_by=excluded.verified_by,verification_hash=excluded.verification_hash,shipping_tax_fee_allowance_minor=excluded.shipping_tax_fee_allowance_minor,coverage_notes=excluded.coverage_notes,updated_at=CURRENT_TIMESTAMP",[variantId,productionMinor,handlingMinor,paymentFeeBps,paymentFeeFixedMinor,source,verifiedAt,expiresAt,productId,mode,evidenceRef,shippingEvidenceRef,user.user_id,verificationHash,shippingTaxFeeAllowanceMinor,args['coverage-notes']]);
 const after=sql.query('SELECT * FROM verified_variant_costs WHERE variant_id=?1 AND checkout_mode=?2',[variantId,mode]).rows[0];
 sql.query('INSERT INTO audit_events(id,actor_key,action,resource_id,detail) VALUES(?1,?2,?3,?4,?5)',[id('evt'),`operator:${user.user_id}`,'pricing.variant_cost.verify',variantId,{productId,mode,evidenceRef,shippingEvidenceRef,source,coverageNotes:args['coverage-notes'],reason:args.reason,shopifyRetail:variant.price,before,after}]);
});
console.log(JSON.stringify({productId,variantId,mode,expiresAt,verificationHash}));db().end();
