import { describe, expect, it, vi } from 'vitest';
import { redeemPaidPurchaseLink } from '../src/app/purchase-claim-flow';

describe('paid purchase link',()=>{
  it('bootstraps a fresh anonymous browser before redeeming its proof',async()=>{
    let cookieReady=false;
    const request=vi.fn(async(path:string)=>{
      if(path==='me'){cookieReady=true;return {kind:'guest'};}
      if(!cookieReady)throw new Error('ANONYMOUS_SESSION_REQUIRED');
      return {checkoutId:'chk_test'};
    });
    await redeemPaidPurchaseLink('one-time-proof',request);
    expect(request.mock.calls.map(call=>call[0])).toEqual(['me','digital/purchase-claims/redeem']);
    expect(request.mock.calls[1]).toEqual(['digital/purchase-claims/redeem','POST',{token:'one-time-proof'}]);
  });
  it('does not consume a proof when session bootstrap fails',async()=>{
    const request=vi.fn(async()=>{throw new Error('SESSION_BOOTSTRAP_FAILED')});
    await expect(redeemPaidPurchaseLink('unused-proof',request)).rejects.toThrow('SESSION_BOOTSTRAP_FAILED');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
