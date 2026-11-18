import {afterEach,expect,it,vi} from 'vitest';
import {buyerDiscount,identityProvider} from '../src/lib/identity-policy';

afterEach(()=>vi.unstubAllEnvs());
const signedIn={kind:'user',portalAuthenticated:true};
const member={...signedIn,portalMember:true};
function preset(name:'raidguild'|'neutral'){
  vi.stubEnv('STORE_PRESET',name);
  vi.stubEnv('IDENTITY_PROVIDER',undefined);
  vi.stubEnv('DISCOUNT_POLICY',undefined);
}

it('keeps the RaidGuild tiers exclusive and requires a fresh verified sign-in',()=>{
  preset('raidguild');
  expect(buyerDiscount(signedIn)).toEqual({tier:'portal',bps:250});
  expect(buyerDiscount(member)).toEqual({tier:'member',bps:2500});
  expect(buyerDiscount({...member,portalAuthenticated:false}).bps).toBe(0);
  expect(buyerDiscount({...member,kind:'agent'}).bps).toBe(0);
  vi.stubEnv('IDENTITY_PROVIDER','disabled');
  expect(buyerDiscount(member).bps).toBe(0);
});

it('allows Portal identity independently of the discount policy',()=>{
  preset('neutral');
  expect(identityProvider()).toBe('disabled');
  vi.stubEnv('IDENTITY_PROVIDER','portal');
  expect(identityProvider()).toBe('portal');
  expect(buyerDiscount(member).bps).toBe(0);
  vi.stubEnv('DISCOUNT_POLICY','raidguild');
  expect(buyerDiscount(member).bps).toBe(2500);
});
