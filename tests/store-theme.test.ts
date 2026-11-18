import {afterAll,afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {publicConfig} from '../src/lib/config';
import {buyerDiscount,identityProvider} from '../src/lib/identity-policy';
import {resolvedStorefront,themeCss} from '../src/lib/store-theme';
import {storePreset} from '../src/lib/store-presets';

const directory=mkdtempSync(join(tmpdir(),'commerce-theme-test-'));
const file=join(directory,'theme.json');
const example=JSON.parse(readFileSync('themes/neutral.example.json','utf8'));
afterEach(()=>{vi.unstubAllEnvs()});
afterAll(()=>rmSync(directory,{recursive:true,force:true}));
const useTheme=(theme:unknown)=>{writeFileSync(file,JSON.stringify(theme));vi.stubEnv('STORE_THEME_FILE',file)};

describe('custom presentation theme',()=>{
  it('preserves the default RaidGuild storefront when no file is configured',()=>{
    vi.stubEnv('STORE_PRESET','raidguild');vi.stubEnv('STORE_THEME_FILE','');
    expect(resolvedStorefront()).toEqual(storePreset());
    expect(themeCss(resolvedStorefront().theme)).toBe('');
  });
  it('overlays a neutral preset at runtime without exposing its file path or changing identity',()=>{
    vi.stubEnv('STORE_PRESET','neutral');vi.stubEnv('APP_MODE','preview');useTheme(example);
    const resolved=resolvedStorefront();
    expect(resolved).toMatchObject({id:'neutral',version:1,brand:{name:'Northstar Goods',logoUrl:'/store-mark.svg'},copy:{homeHeadline:'Useful things.',showBounty:false}});
    expect(identityProvider()).toBe('disabled');
    expect(buyerDiscount({kind:'user',portalAuthenticated:true,portalMember:true}).bps).toBe(0);
    const config=publicConfig();
    expect(config.storefront.brand.name).toBe('Northstar Goods');
    expect(JSON.stringify(config)).not.toContain(file);
    const css=themeCss(resolved.theme);
    expect(css).toContain('html[data-store-theme="custom"]');
    expect(css).toContain('html.dark[data-store-theme="custom"]');
    expect(css).toContain('--background:#f4f7f5;');
    expect(css).toContain('--background:#10262d;');
    expect(css).toContain('--moloch-500:#185c65;');
    expect(css).toContain('--scroll-100:#f4f7f5;');
    expect(css).toContain('--store-font-display:\'Mazius Display\';');
  });
  it('rejects functional fields, remote logos, unsafe font names, weak contrast and missing files',()=>{
    vi.stubEnv('STORE_PRESET','neutral');
    useTheme({...example,discounts:{memberBps:2500}});expect(resolvedStorefront).toThrow(/STORE_THEME_FILE/);
    useTheme({...example,brand:{...example.brand,logoUrl:'https://example.com/logo.svg'}});expect(resolvedStorefront).toThrow(/STORE_THEME_FILE/);
    useTheme({...example,fonts:{...example.fonts,body:'url(evil)'}});expect(resolvedStorefront).toThrow(/STORE_THEME_FILE/);
    useTheme({...example,colors:{...example.colors,light:{...example.colors.light,foreground:'#f4f7f5'}}});expect(resolvedStorefront).toThrow(/STORE_THEME_FILE/);
    vi.stubEnv('STORE_THEME_FILE',join(directory,'missing.json'));expect(resolvedStorefront).toThrow(/STORE_THEME_FILE/);
  });
  it('rejects unreadable muted text in either appearance',()=>{
    for(const mode of ['light','dark']){
      const current=example.colors[mode];
      useTheme({...example,colors:{...example.colors,[mode]:{...current,mutedForeground:current.muted}}});
      expect(resolvedStorefront).toThrow(/STORE_THEME_FILE/);
    }
  });
  it('accepts a copy-only overlay and leaves the base preset behavior unchanged',()=>{
    vi.stubEnv('STORE_PRESET','raidguild');useTheme({version:1,brand:{name:'Community Shop'},copy:{homeHeadline:'A fresh shelf.'}});
    expect(resolvedStorefront()).toMatchObject({id:'raidguild',brand:{name:'Community Shop',logoUrl:'/crossed-swords.svg'},copy:{homeHeadline:'A fresh shelf.',homeEmphasis:'Carried into your world.'}});
    expect(identityProvider()).toBe('portal');
    expect(buyerDiscount({kind:'user',portalAuthenticated:true,portalMember:true}).bps).toBe(2500);
  });
});
