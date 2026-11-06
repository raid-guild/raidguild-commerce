import type { NextConfig } from 'next';
import { discoveryLinkHeader } from './src/lib/agent-discovery';
const config: NextConfig = { output: 'standalone', serverExternalPackages: ['viem','sharp'], async headers(){return [
 ...['/','/developers'].map(source=>({source,headers:[{key:'Link',value:discoveryLinkHeader}]})),
 {source:'/skills/raidguild-commerce/SKILL.md',headers:[{key:'Content-Type',value:'text/markdown; charset=utf-8'},{key:'X-Content-Type-Options',value:'nosniff'}]}
];} };
export default config;
