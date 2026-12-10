import {afterEach,describe,expect,it,vi} from 'vitest';
import {allowedBrowserOrigins,requireOrigin} from '../src/lib/security';

afterEach(()=>vi.unstubAllEnvs());
function origin(value?:string){return new Request('https://raidguild-commerce-production.up.railway.app/api/v1/pricing/quotes',{headers:value?{origin:value}:{}})}

describe('browser mutation origins',()=>{
  it('accepts only the canonical origin and explicitly configured exact HTTPS aliases',()=>{
    vi.stubEnv('APP_MODE','preview');vi.stubEnv('APP_ORIGIN','https://raidguild-commerce-production.up.railway.app');
    vi.stubEnv('COMMERCE_ADDITIONAL_ORIGINS','https://store.raidguild.org, https://other.example');
    expect(allowedBrowserOrigins()).toEqual(['https://raidguild-commerce-production.up.railway.app','https://store.raidguild.org','https://other.example']);
    expect(()=>requireOrigin(origin('https://raidguild-commerce-production.up.railway.app'))).not.toThrow();
    expect(()=>requireOrigin(origin('https://store.raidguild.org'))).not.toThrow();
    for(const value of [undefined,'null','https://evil.example','https://store.raidguild.org.evil.example','http://store.raidguild.org','https://store.raidguild.org:444'])
      expect(()=>requireOrigin(origin(value))).toThrowError(expect.objectContaining({code:'BAD_ORIGIN'}));
  });
  it.each(['http://store.raidguild.org','https://store.raidguild.org/path','https://store.raidguild.org/','https://user:pass@store.raidguild.org','*.raidguild.org'])('fails closed for malformed alias %s',value=>{
    vi.stubEnv('APP_MODE','preview');vi.stubEnv('APP_ORIGIN','https://raidguild-commerce-production.up.railway.app');
    vi.stubEnv('COMMERCE_ADDITIONAL_ORIGINS',value);
    expect(()=>requireOrigin(origin('https://store.raidguild.org'))).toThrowError(expect.objectContaining({code:'INVALID_ADDITIONAL_ORIGIN'}));
  });
});
