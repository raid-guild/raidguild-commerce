import { db } from './db';
import { canonicalHash, HttpError, type Actor } from './security';
import { discountBps, floorMinor, tierPrice } from './pricing';

export type PhysicalPrice = {
  status:'ready_physical_test'|'physical_test_unavailable'; reason:string|null;
  baseMinor:number; discountBps:number; discountMinor:number; finalMinor:number|null;
  tier:'guest'|'portal'|'member'; floorApplied:boolean; costFingerprint:string|null;
};

// A verified cost is scoped to one Shopify variant, product and payment mode.
// Old unscoped rows never qualify. No cost figure is returned to the buyer.
export function physicalPrice(a:Actor,productId:string,variantId:string,baseMinor:number,mode:'shopify_test'|'live'):PhysicalPrice {
  const bps=discountBps(a);
  const tier=bps===2500?'member':bps===250?'portal':'guest';
  const unavailable=(reason:string):PhysicalPrice=>({status:'physical_test_unavailable',reason,baseMinor,discountBps:bps,discountMinor:0,finalMinor:null,tier,floorApplied:false,costFingerprint:null});
  const cost=db().query('SELECT * FROM verified_variant_costs WHERE variant_id=?1 AND product_id=?2 AND checkout_mode=?3 AND verified_at<=CURRENT_TIMESTAMP AND expires_at>CURRENT_TIMESTAMP',[variantId,productId,mode]).rows[0];
  if(!cost||cost.buyer_shipping_verified!==1||!cost.evidence_ref||!cost.shipping_evidence_ref||!cost.verified_by||!cost.verification_hash) return unavailable('COST_OR_SHIPPING_UNVERIFIED');
  // Only an approved, applicable net-sales fee can participate in this test
  // floor. Without one, simulate zero admin fee; test orders never settle.
  const today=new Date().toISOString().slice(0,10);
  const policy=db().query('SELECT * FROM settlement_policies WHERE effective_from<=?1 ORDER BY effective_from DESC LIMIT 1',[today]).rows[0];
  if(policy&&(policy.fee_basis!=='net_product_sales_v1'||policy.minimum_fee_minor!==0||policy.reserve_bps!==0))return unavailable('FEE_POLICY_UNSUPPORTED');
  if(mode==='live'&&!policy)return unavailable('FEE_POLICY_NOT_APPROVED');
  const policyBps=policy?.fee_bps??0;
  const effectiveBps=cost.payment_fee_bps+policyBps;
  if(effectiveBps>=10000)return unavailable('COST_FLOOR_INVALID');
  const expectedHash=canonicalHash({productId,variantId,mode,productionMinor:cost.production_minor,handlingMinor:cost.handling_minor,paymentFeeBps:cost.payment_fee_bps,paymentFeeFixedMinor:cost.payment_fee_fixed_minor,buyerShippingVerified:cost.buyer_shipping_verified,source:cost.source,evidenceRef:cost.evidence_ref,shippingEvidenceRef:cost.shipping_evidence_ref,verifiedBy:cost.verified_by,verifiedAt:cost.verified_at,expiresAt:cost.expires_at});
  if(expectedHash!==cost.verification_hash)return unavailable('COST_EVIDENCE_CHANGED');
  let floor:number;
  try{floor=floorMinor(cost.production_minor,cost.handling_minor,effectiveBps,cost.payment_fee_fixed_minor);}catch{return unavailable('COST_FLOOR_INVALID')}
  if(baseMinor<floor)return unavailable('BASE_PRICE_BELOW_COST');
  const nominal=tierPrice(baseMinor,bps,0);
  const finalMinor=Math.max(nominal,floor);
  return {status:'ready_physical_test',reason:null,baseMinor,discountBps:bps,discountMinor:baseMinor-finalMinor,finalMinor,tier,floorApplied:finalMinor>nominal,costFingerprint:canonicalHash({verificationHash:expectedHash,policyId:policy?.id||null,policyBps,effectiveBps,floor,baseMinor})};
}

export function requireCurrentPhysicalPrice(a:Actor,productId:string,variantId:string,baseMinor:number,mode:'shopify_test'|'live',expected:{finalMinor:number;discountBps:number;costFingerprint:string}):PhysicalPrice {
  if(expected.discountBps>0){
    if(a.kind!=='user'||!a.userId)throw new HttpError(409,'PHYSICAL_PRICE_CHANGED');
    const fresh=db().query(`SELECT 1 FROM sessions WHERE user_id=?1 AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP AND portal_authenticated_until>CURRENT_TIMESTAMP ${expected.discountBps===2500?'AND portal_member_until>CURRENT_TIMESTAMP':''} LIMIT 1`,[a.userId]);
    if(!fresh.rowCount)throw new HttpError(409,'PHYSICAL_PRICE_CHANGED');
  }
  const now=physicalPrice(a,productId,variantId,baseMinor,mode);
  if(now.status!=='ready_physical_test'||now.finalMinor!==expected.finalMinor||now.discountBps!==expected.discountBps||now.costFingerprint!==expected.costFingerprint)throw new HttpError(409,'PHYSICAL_PRICE_CHANGED');
  return now;
}
