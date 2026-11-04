import { db, tx } from './db';
import { canonicalHash, HttpError } from './security';
import { assertPreviewReadOnly } from './config';

export function workOnce(): boolean {
  assertPreviewReadOnly();
  return tx(sql=>{
    const r=sql.query("SELECT * FROM jobs WHERE status IN ('queued','failed') AND attempts<5 ORDER BY created_at LIMIT 1");
    if(!r.rowCount)return false;
    const j=r.rows[0];
    sql.query("UPDATE jobs SET status='running',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[j.id]);
    try {
      if(j.kind!=='publish')throw new HttpError(422,'UNKNOWN_JOB');
      const o=sql.query('SELECT o.*,r.body,r.body_hash FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.current_revision WHERE o.id=?1',[j.aggregate_id]);
      if(!o.rowCount||o.rows[0].status!=='publishing'||o.rows[0].approved_revision!==j.payload.revision||o.rows[0].current_revision!==j.payload.revision)throw new HttpError(409,'PUBLICATION_STALE');
      const review=sql.query("SELECT 1 FROM reviews WHERE offering_id=?1 AND revision=?2 AND body_hash=?3 AND decision='approve'",[j.aggregate_id,j.payload.revision,o.rows[0].body_hash]);
      if(!review.rowCount)throw new HttpError(409,'APPROVAL_MISSING');
      const binding=`mock:${j.aggregate_id}:${j.payload.revision}`;
      sql.query('INSERT INTO publications(offering_id,revision,mock_binding) VALUES(?1,?2,?3) ON CONFLICT(offering_id) DO UPDATE SET revision=?2,mock_binding=?3,published_at=CURRENT_TIMESTAMP',[j.aggregate_id,j.payload.revision,binding]);
      const slug=o.rows[0].slug||`${o.rows[0].body.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)}-${j.aggregate_id.slice(-6)}`;
      sql.query("UPDATE offerings SET status='published',published_revision=?2,slug=?3,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[j.aggregate_id,j.payload.revision,slug]);
      sql.query("UPDATE jobs SET status='done',error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[j.id]);
    }catch(e){sql.query("UPDATE jobs SET status='failed',error=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?1",[j.id,e instanceof Error?e.message:'error']);if(j.attempts+1>=5) sql.query("UPDATE offerings SET status='failed',updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND status='publishing' AND approved_revision=?2",[j.aggregate_id,j.payload.revision]);}
    return true;
  });
}
