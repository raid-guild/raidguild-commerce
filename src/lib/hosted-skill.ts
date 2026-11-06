import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { discovery } from './agent-discovery';
export function skillBytes() { return readFileSync(join(process.cwd(), 'public/skills/raidguild-commerce/SKILL.md')); }
export function skillIndex() { const bytes=skillBytes();return { $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json', skills: [{name:discovery.skillName,type:'skill-md',description:discovery.skillDescription,url:discovery.links.skill,digest:`sha256:${createHash('sha256').update(bytes).digest('hex')}`}] }; }
export function skillResponse() { return new Response(new Uint8Array(skillBytes()), {headers:{'Content-Type':'text/markdown; charset=utf-8','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'}}); }
