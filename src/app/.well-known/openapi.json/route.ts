import { spec } from '@/lib/openapi';
export function GET(){return Response.json(spec,{headers:{'Content-Type':'application/vnd.oai.openapi+json; charset=utf-8','Cache-Control':'public,max-age=300'}});}
