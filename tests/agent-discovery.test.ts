import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spec} from '../src/lib/openapi';
import {discovery,agentManifest,llmsText,discoveryLinkHeader} from '../src/lib/agent-discovery';
import {skillBytes,skillIndex,skillResponse} from '../src/lib/hosted-skill';
import {submissionBody} from '../src/lib/creator';
import {GET as manifestGet} from '../src/app/.well-known/agent.json/route';
import {GET as llmsGet} from '../src/app/llms.txt/route';
import {GET as unknownSkill} from '../src/app/skills/[...path]/route';
import nextConfig from '../next.config';
const paths=spec.paths as Record<string,any>;
describe('agent discovery contract',()=>{
 it('serves actual JSON and text with one digest-verified skill',async()=>{
  expect((await manifestGet().json()).kind).toBe(agentManifest.kind);
  expect(llmsGet().headers.get('content-type')).toContain('text/plain');
  expect(await llmsGet().text()).toBe(llmsText);
  expect(skillResponse().headers.get('content-type')).toContain('text/markdown');
  expect(await skillResponse().text()).toBe(skillBytes().toString());
  const item=skillIndex().skills[0];expect(item.digest).toBe('sha256:'+createHash('sha256').update(skillBytes()).digest('hex'));
  expect(item.url).toBe(discovery.links.skill);expect(item.type).toBe('skill-md');
  expect(skillBytes().toString()).toContain('description: '+item.description);
  expect(unknownSkill().status).toBe(404);
 });
 it('exposes shared discovery links in HTTP headers',async()=>{
  const headers=await nextConfig.headers!();
  for(const source of ['/','/developers'])expect(headers.find(h=>h.source===source)?.headers).toContainEqual({key:'Link',value:discoveryLinkHeader});
  for(const link of Object.values(discovery.links))expect(llmsText).toContain(link);
 });
 it('has unique operation IDs and resolving schema refs',()=>{
  const ids=Object.values(paths).flatMap(methods=>Object.values(methods).map((op:any)=>op.operationId));
  expect(ids.every(Boolean)).toBe(true);expect(new Set(ids).size).toBe(ids.length);
  const visit=(value:any)=>{if(!value||typeof value!=='object')return;if(value.$ref){expect(value.$ref).toMatch(/^#\/components\/schemas\//);expect((spec.components.schemas as any)[value.$ref.split('/').pop()]).toBeDefined();}Object.values(value).forEach(visit);};visit(spec);
 });
 it('advertises scoped agents only on implemented hosted workflows',()=>{
  expect(paths['/api/v1/creator/submissions'].post['x-agent-scopes']).toEqual(['submissions:write:own']);
  expect(paths['/api/v1/creator/submissions/{id}/submit'].post['x-agent-scopes']).toContain('submissions:submit');
  expect(paths['/api/v1/finance/statements'].post['x-agent-scopes']).toEqual(['finance:prepare:odyssy']);
  expect(paths['/api/v1/finance/costs.csv'].get['x-agent-scopes-any']).not.toContain('finance:read:guild');
  for(const [path,method] of [['/api/v1/creator/agreement/accept','post'],['/api/v1/creator/submissions/{id}/review','post'],['/api/v1/finance/costs','post'],['/api/v1/finance/checkouts/{id}/reconcile','post']])expect(paths[path][method].security).toEqual([{sessionCookie:[]}]);
  expect(paths['/api/v1/submissions'].post['x-runtime']).toBe('demo-only');
  expect(paths['/api/v1/pricing/quotes'].post.parameters.some((p:any)=>p.name==='Idempotency-Key')).toBe(false);
  expect(paths['/api/v1/creator/submissions'].post.parameters.some((p:any)=>p.name==='Idempotency-Key')).toBe(true);
 });
 it('provides a complete creator draft example accepted by executable validation',()=>{
  const text=readFileSync('public/skills/raidguild-commerce/SKILL.md','utf8');
  const sample=JSON.parse(text.match(/```json\n([\s\S]*?)\n```/)![1]);
  expect(submissionBody.safeParse(sample).success).toBe(true);
 });
});
