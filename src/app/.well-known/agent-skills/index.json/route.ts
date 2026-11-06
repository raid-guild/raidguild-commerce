import { skillIndex } from '@/lib/hosted-skill';
export const runtime='nodejs';
export function GET(){return Response.json(skillIndex(),{headers:{'Cache-Control':'public, max-age=300'}});}
