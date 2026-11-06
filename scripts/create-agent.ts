import { db } from '../src/lib/db';
import { hash, token } from '../src/lib/security';
const raw=token();
db().query("INSERT INTO agent_credentials(token_hash,name,owner_user_id,scopes,creator_id,expires_at) VALUES(?1,?2,'demo_creator',?3,'demo_creator',datetime(CURRENT_TIMESTAMP,'+30 days'))",[hash(raw),'Demo creator agent',['catalog:read','submissions:write:own','submissions:submit']]);
console.log('Store this token securely; it is shown once:',raw); await db().end();
