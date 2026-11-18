import {readFileSync,statSync} from 'node:fs';
import {isAbsolute,resolve} from 'node:path';
import {z} from 'zod';
import {storePreset,type StorePreset} from './store-presets';

const hex=z.string().regex(/^#[0-9a-fA-F]{6}$/);
function luminance(hexColor:string):number{
  const channels=[1,3,5].map(index=>parseInt(hexColor.slice(index,index+2),16)/255).map(channel=>channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4);
  return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
}
function contrast(a:string,b:string):number{const first=luminance(a),second=luminance(b);return (Math.max(first,second)+0.05)/(Math.min(first,second)+0.05);}
const palette=z.object({
  background:hex,foreground:hex,surface:hex,surfaceForeground:hex,
  muted:hex,mutedForeground:hex,border:hex,
  primary:hex,primaryForeground:hex,secondary:hex,secondaryForeground:hex,
  accent:hex,accentForeground:hex,deep:hex,field:hex,signal:hex,highlight:hex,
}).strict().superRefine((value,ctx)=>{
  for(const [foreground,background] of [['foreground','background'],['surfaceForeground','surface'],['primaryForeground','primary'],['secondaryForeground','secondary'],['accentForeground','accent'],['field','deep'],['mutedForeground','muted']] as const){
    if(contrast(value[foreground],value[background])<4.5)ctx.addIssue({code:'custom',path:[foreground],message:`${foreground} needs 4.5:1 contrast against ${background}`});
  }
});
export type StorePalette=z.infer<typeof palette>;

const textKeys=[
  'homeEyebrow','homeHeadline','homeEmphasis','homeIntro','homeNote',
  'featuredEyebrow','featuredTitle','exploreEyebrow','exploreTitle',
  'outroEyebrow','outroText','catalogEyebrow','catalogTitle','catalogIntro','catalogSearch',
  'bountyEyebrow','bountyTitle','bountyText','bountyLink','bountyNote',
] as const;
const copyFields=Object.fromEntries(textKeys.map(key=>[key,z.string().max(600).optional()]));
const logo=z.string().refine(value=>value==='/crossed-swords.svg'||value==='/store-mark.svg'||/^\/store-assets\/[a-z0-9][a-z0-9/_-]*\.(?:png|webp)$/.test(value),'Use a built-in logo or a local PNG/WebP under /store-assets');
const font=z.enum(['Afacad Flux','Ubuntu','Mazius Display','EB Garamond','Ubuntu Mono']);
const themeSchema=z.object({
  version:z.literal(1),
  brand:z.object({name:z.string().trim().min(1).max(80).optional(),storeLabel:z.string().trim().min(1).max(40).optional(),logoUrl:logo.optional(),logoAlt:z.string().max(120).optional(),footer:z.string().max(240).optional()}).strict().optional(),
  copy:z.object({...copyFields,showBounty:z.boolean().optional()}).strict().optional(),
  studio:z.object({headline:z.string().max(160).optional(),workspace:z.string().max(500).optional()}).strict().optional(),
  fonts:z.object({body:font,display:font,mono:font}).strict().optional(),
  colors:z.object({light:palette,dark:palette}).strict().optional(),
}).strict();
type ThemeFile=z.infer<typeof themeSchema>;
export type PublicTheme={version:1;fonts?:ThemeFile['fonts'];colors?:ThemeFile['colors']};
export type ResolvedStorefront=StorePreset&{theme?:PublicTheme};

function themeFile():ThemeFile|null{
  const configured=process.env.STORE_THEME_FILE;
  if(!configured)return null;
  try{
    if(!configured.endsWith('.json'))throw new Error('extension');
    const path=isAbsolute(configured)?configured:resolve(process.cwd(),configured);
    const info=statSync(path);
    if(!info.isFile()||info.size>65536)throw new Error('size');
    const parsed=themeSchema.parse(JSON.parse(readFileSync(path,'utf8')));
    const logoUrl=parsed.brand?.logoUrl;
    if(logoUrl?.startsWith('/store-assets/')){
      const asset=statSync(resolve(process.cwd(),'public',logoUrl.slice(1)));
      if(!asset.isFile()||asset.size>1048576)throw new Error('logo');
    }
    return parsed;
  }catch{throw new Error('STORE_THEME_FILE is invalid or unavailable');}
}

/** Presentation-only overlay. Base preset identity and catalog decisions remain unchanged. */
export function resolvedStorefront():ResolvedStorefront{
  const base=storePreset(),override=themeFile();
  if(!override)return base;
  const colors=override.colors?.light;
  return {
    ...base,
    brand:{...base.brand,...override.brand,colors:colors?{signal:colors.signal,deep:colors.deep,field:colors.field,highlight:colors.highlight}:base.brand.colors},
    copy:{...base.copy,...override.copy} as StorePreset['copy'],
    studio:{...base.studio,...override.studio},
    theme:{version:1,...(override.fonts?{fonts:override.fonts}:{}),...(override.colors?{colors:override.colors}:{})},
  };
}

function cssPalette(p:StorePalette):string{
  const values:Record<string,string>={
    background:p.background,foreground:p.foreground,card:p.surface,'card-foreground':p.surfaceForeground,popover:p.surface,'popover-foreground':p.surfaceForeground,
    muted:p.muted,'muted-foreground':p.mutedForeground,border:p.border,input:p.border,
    primary:p.primary,'primary-foreground':p.primaryForeground,secondary:p.secondary,'secondary-foreground':p.secondaryForeground,
    accent:p.accent,'accent-foreground':p.accentForeground,ring:p.signal,
    destructive:p.signal,'chart-1':p.primary,'chart-2':p.signal,'chart-3':p.highlight,'chart-4':p.secondary,'chart-5':p.mutedForeground,
    sidebar:p.surface,'sidebar-foreground':p.surfaceForeground,'sidebar-primary':p.primary,'sidebar-primary-foreground':p.primaryForeground,'sidebar-accent':p.secondary,'sidebar-accent-foreground':p.secondaryForeground,'sidebar-border':p.border,'sidebar-ring':p.signal,
    'reign-ink':p.foreground,'reign-deep':p.deep,'reign-field':p.field,'reign-signal':p.signal,'reign-highlight':p.highlight,'reign-navy':p.deep,
    'moloch-100':p.secondary,'moloch-200':p.muted,'moloch-300':p.accent,'moloch-400':p.signal,'moloch-500':p.primary,'moloch-600':p.deep,'moloch-700':p.deep,'moloch-800':p.deep,
    'scroll-100':p.background,'scroll-200':p.surface,'scroll-300':p.highlight,'scroll-400':p.highlight,'scroll-500':p.secondary,'scroll-600':p.mutedForeground,'scroll-700':p.foreground,'scroll-800':p.deep,
    'neutral-100':p.muted,'neutral-200':p.border,'neutral-300':p.border,'neutral-400':p.mutedForeground,'neutral-500':p.mutedForeground,'neutral-600':p.mutedForeground,'neutral-700':p.foreground,'neutral-800':p.deep,'neutral-white':p.surface,'neutral-black':p.deep,
  };
  return Object.entries(values).map(([key,value])=>`--${key}:${value};`).join('');
}

/** Values are parsed as hex and enumerated font names before reaching CSS. */
export function themeCss(theme:PublicTheme|undefined):string{
  if(!theme)return '';
  const fonts=theme.fonts?`--store-font-body:'${theme.fonts.body}';--store-font-display:'${theme.fonts.display}';--store-font-mono:'${theme.fonts.mono}';--font-body:'${theme.fonts.body}';--font-display:'${theme.fonts.display}';--font-mono:'${theme.fonts.mono}';`:'';
  return `html[data-store-theme="custom"]{${fonts}${theme.colors?cssPalette(theme.colors.light):''}}${theme.colors?`html.dark[data-store-theme="custom"]{${cssPalette(theme.colors.dark)}}`:''}`;
}
