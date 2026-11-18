import type { Metadata } from 'next';
import {connection} from 'next/server';
import BrandProvider from './provider';
import {resolvedStorefront,themeCss} from '@/lib/store-theme';
import './globals.css';
export async function generateMetadata():Promise<Metadata>{await connection();const preset=resolvedStorefront();return {title:`${preset.brand.name} ${preset.brand.storeLabel} | Commerce`,description:preset.copy.homeIntro};}
export default async function RootLayout({children}:{children:React.ReactNode}){
  await connection();
  const current=resolvedStorefront(),colors=current.brand.colors;
  const style=current.id==='neutral'&&!current.theme?.colors?{'--reign-signal':colors.signal,'--reign-deep':colors.deep,'--reign-field':colors.field,'--reign-highlight':colors.highlight,'--ring':colors.signal} as React.CSSProperties:undefined;
  return <html lang="en" data-store-theme={current.theme?'custom':undefined}><head>{current.theme&&<style id="store-theme" dangerouslySetInnerHTML={{__html:themeCss(current.theme)}}/>}</head><body style={style}><BrandProvider>{children}</BrandProvider></body></html>;
}
