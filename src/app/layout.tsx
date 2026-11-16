import type { Metadata } from 'next';
import BrandProvider from './provider';
import {storePreset} from '@/lib/store-presets';
import './globals.css';
const preset=storePreset();
export const metadata:Metadata={title:`${preset.brand.name} ${preset.brand.storeLabel} | Commerce`,description:preset.copy.homeIntro};
export default function RootLayout({children}:{children:React.ReactNode}){const current=storePreset();const colors=current.brand.colors;const style=current.id==='neutral'?{'--reign-signal':colors.signal,'--reign-deep':colors.deep,'--reign-field':colors.field,'--reign-highlight':colors.highlight,'--ring':colors.signal} as React.CSSProperties:undefined;return <html lang="en"><body style={style}><BrandProvider>{children}</BrandProvider></body></html>}
