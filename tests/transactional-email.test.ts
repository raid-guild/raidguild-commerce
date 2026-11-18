import {afterEach,describe,expect,it,vi} from 'vitest';
import {sendTransactionalEmail,transactionalEmailReady} from '../src/lib/transactional-email';

const message={to:'buyer@example.com',subject:'Test receipt',text:'Private test link'};
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});

describe('transactional email selection',()=>{
  it('captures local Shopify test receipts without network delivery',async()=>{
    vi.stubEnv('EMAIL_PROVIDER','capture');
    vi.stubEnv('RAILWAY_ENVIRONMENT_ID','');
    vi.stubEnv('COMMERCE_CHECKOUT_MODE','shopify_test');
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    expect(transactionalEmailReady()).toBe(true);
    expect(await sendTransactionalEmail(message)).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    for(const [key,value] of [['COMMERCE_CHECKOUT_MODE','live'],['RAILWAY_ENVIRONMENT_ID','railway'],['NODE_ENV','production']] as const){
      const previous=process.env[key];
      vi.stubEnv(key,value);
      expect(transactionalEmailReady()).toBe(false);
      expect(await sendTransactionalEmail(message)).toBe(false);
      vi.stubEnv(key,previous);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not fall back to SendGrid when disabled or misconfigured',async()=>{
    vi.stubEnv('SENDGRID_API_KEY','configured');
    vi.stubEnv('COMMERCE_EMAIL_FROM','receipts@example.com');
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    for(const provider of ['disabled','unknown']){
      vi.stubEnv('EMAIL_PROVIDER',provider);
      expect(transactionalEmailReady()).toBe(false);
      expect(await sendTransactionalEmail(message)).toBe(false);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});
