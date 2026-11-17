import {storePreset} from './store-presets';

export function identityProvider(): 'portal'|'disabled' {
  const provider=process.env.IDENTITY_PROVIDER ?? (storePreset().id==='raidguild'?'portal':'disabled');
  if(provider!=='portal'&&provider!=='disabled')throw new Error('IDENTITY_PROVIDER must be portal or disabled');
  return provider;
}

export function discountPolicy(){
  const name=process.env.DISCOUNT_POLICY ?? (storePreset().id==='raidguild'?'raidguild':'disabled');
  if(name!=='raidguild'&&name!=='disabled')throw new Error('DISCOUNT_POLICY must be raidguild or disabled');
  return {authenticatedBps:name==='raidguild'?250:0,memberBps:name==='raidguild'?2500:0};
}

type VerifiedIdentity={kind:string;portalAuthenticated?:boolean;portalMember?:boolean};
export function buyerEligibility(actor:VerifiedIdentity):'guest'|'authenticated'|'member'{
  if(identityProvider()!=='portal'||actor.kind!=='user'||!actor.portalAuthenticated)return 'guest';
  return actor.portalMember?'member':'authenticated';
}

export function buyerDiscount(actor:VerifiedIdentity){
  const eligibility=buyerEligibility(actor),policy=discountPolicy();
  if(eligibility==='member'&&policy.memberBps)return {tier:'member' as const,bps:policy.memberBps};
  if(eligibility!=='guest'&&policy.authenticatedBps)return {tier:'portal' as const,bps:policy.authenticatedBps};
  return {tier:'guest' as const,bps:0};
}
