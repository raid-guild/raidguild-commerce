import type { Metadata } from 'next';
import BrandProvider from './provider';
import './globals.css';
export const metadata:Metadata={title:'RaidGuild Commerce | Demo',description:'RaidGuild commerce module demo'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body><BrandProvider>{children}</BrandProvider></body></html>}
