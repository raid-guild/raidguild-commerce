import {db,tx} from '../src/lib/db';
const names=['Changed material title','Idempotent'];
await tx(async sql=>{
  const orders=await sql.query("SELECT id,cart_id FROM orders WHERE email IN ('test@example.com','e2e@example.com')");
  for(const o of orders.rows){
    await sql.query('DELETE FROM guest_access WHERE order_id=$1',[o.id]);await sql.query('DELETE FROM claims WHERE order_id=$1',[o.id]);await sql.query('DELETE FROM entitlements WHERE order_id=$1',[o.id]);await sql.query("DELETE FROM outbox WHERE payload->>'orderId'=$1",[o.id]);await sql.query('DELETE FROM orders WHERE id=$1',[o.id]);await sql.query('DELETE FROM carts WHERE id=$1',[o.cart_id]);
  }
  const found=await sql.query("SELECT DISTINCT o.id FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id WHERE r.body->>'title'=ANY($1) OR r.body->>'title' LIKE 'E2E Digital %'",[names]);
  for(const o of found.rows){
    await sql.query('DELETE FROM jobs WHERE aggregate_id=$1',[o.id]);await sql.query('DELETE FROM publications WHERE offering_id=$1',[o.id]);await sql.query('DELETE FROM reviews WHERE offering_id=$1',[o.id]);await sql.query('DELETE FROM offering_revisions WHERE offering_id=$1',[o.id]);await sql.query('DELETE FROM offerings WHERE id=$1',[o.id]);
  }
  console.log(`Removed ${found.rowCount} test offerings and ${orders.rowCount} test orders`);
});
await db().end();
