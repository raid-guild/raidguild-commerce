import {test,expect} from '@playwright/test';
import {db} from '../src/lib/db';
test.afterEach(async()=>{
  const ids=(await db().query("SELECT o.id FROM offerings o JOIN offering_revisions r ON r.offering_id=o.id AND r.revision=o.current_revision WHERE json_extract(r.body,'$.title') LIKE 'E2E Digital %'")).rows.map(r=>r.id as string);
  if(!ids.length)return;
  const orders=(await db().query("SELECT id,cart_id FROM orders WHERE email='e2e@example.com'")).rows;
  for(const order of orders){await db().query('DELETE FROM guest_access WHERE order_id=?1',[order.id]);await db().query('DELETE FROM claims WHERE order_id=?1',[order.id]);await db().query('DELETE FROM entitlements WHERE order_id=?1',[order.id]);await db().query("DELETE FROM outbox WHERE json_extract(payload,'$.orderId')=?1",[order.id]);await db().query('DELETE FROM orders WHERE id=?1',[order.id]);await db().query('DELETE FROM carts WHERE id=?1',[order.cart_id]);}
  for(const offering of ids){await db().query('DELETE FROM jobs WHERE aggregate_id=?1',[offering]);await db().query('DELETE FROM publications WHERE offering_id=?1',[offering]);await db().query('DELETE FROM reviews WHERE offering_id=?1',[offering]);await db().query('DELETE FROM offering_revisions WHERE offering_id=?1',[offering]);await db().query('DELETE FROM offerings WHERE id=?1',[offering]);}
});

test('creator review publish and guest digital purchase proof',async({browser})=>{
  const creator=await browser.newContext(); const page=await creator.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading',{name:/Tools, stories and gear/})).toBeVisible();
  await page.getByRole('button',{name:/Guest/}).click();
  await page.getByRole('button',{name:'creator',exact:true}).click();
  await expect(page.getByRole('button',{name:/^creator ▾$/})).toBeVisible();
  await page.getByRole('link',{name:'Creator studio'}).click();
  await expect(page.getByRole('heading',{name:'Make something real.'})).toBeVisible();
  const title=`E2E Digital ${Date.now()}`;
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Product type').selectOption('digital');
  await page.getByLabel('Description').fill('A digital item made by an agent-friendly workflow.');
  await page.getByLabel('Proposed price (USD)').fill('12');
  await page.getByLabel('Capability key').fill('game:e2e');
  await page.getByRole('checkbox').check();
  await page.getByRole('button',{name:'Submit for review'}).click();
  await expect(page.getByText('Submitted for manager review.')).toBeVisible();
  await page.getByRole('button',{name:/creator ▾/}).click();
  await page.getByRole('button',{name:'manager',exact:true}).click();
  await expect(page.getByRole('button',{name:/^manager ▾$/})).toBeVisible();
  await page.getByRole('link',{name:'Review'}).click();
  await expect(page.getByText(title)).toBeVisible();
  const card=page.locator('.panel').filter({hasText:title});
  await card.getByRole('button',{name:'Approve revision'}).click();
  await expect(card.getByRole('button',{name:'Publish demo product'})).toBeVisible();
  await card.getByRole('button',{name:'Publish demo product'}).click();
  await expect(page.getByText(/Publication queued/)).toBeVisible();
  await expect.poll(async()=>{const r=await db().query("SELECT status FROM offerings WHERE id=(SELECT aggregate_id FROM jobs WHERE id=(SELECT id FROM jobs ORDER BY created_at DESC LIMIT 1))");return r.rows[0]?.status}).toBe('published');
  const guest=await browser.newContext(); const buyer=await guest.newPage();
  await buyer.goto('/');
  await expect(buyer.getByText(title)).toBeVisible();
  await buyer.getByText(title).click();
  await buyer.getByRole('button',{name:'Add to cart'}).click();
  await buyer.getByLabel('Receipt email').fill('e2e@example.com');
  await buyer.getByRole('button',{name:'Complete demo purchase'}).click();
  await expect(buyer.getByRole('heading',{name:'Order confirmed.'})).toBeVisible();
  await buyer.getByRole('button',{name:'Claim digital access'}).click();
  await expect(buyer.getByText('Purchase linked to your guest library.')).toBeVisible();
  await buyer.getByRole('button',{name:'View library'}).click();
  await expect(buyer.getByText('game:e2e')).toBeVisible();
  await creator.close();await guest.close();
});

test('anonymous browsers do not share cart idempotency records',async({browser})=>{
  const first=await browser.newContext(),second=await browser.newContext();
  const a=await first.newPage(),b=await second.newPage();
  await a.goto('/');await b.goto('/');
  await expect(a.getByRole('button',{name:/Guest/})).toBeVisible();
  await expect(b.getByRole('button',{name:/Guest/})).toBeVisible();
  // The storefront issues each browser its anonymous session through /me.
  await expect.poll(async()=>first.cookies().then(c=>c.some(x=>x.name==='rg_commerce_anonymous'))).toBe(true);
  await expect.poll(async()=>second.cookies().then(c=>c.some(x=>x.name==='rg_commerce_anonymous'))).toBe(true);
  const options={method:'POST',headers:{Origin:'http://127.0.0.1:3310','Idempotency-Key':'shared-key-across-browsers','Content-Type':'application/json'},data:{}};
  const ar=await first.request.post('/api/v1/carts',options),br=await second.request.post('/api/v1/carts',options);
  expect(ar.status()).toBe(201);expect(br.status()).toBe(201);
  const firstId=(await ar.json()).id,secondId=(await br.json()).id;
  expect(firstId).not.toBe(secondId);
  db().query("DELETE FROM idempotency WHERE operation='cart.create' AND json_extract(response,'$.id') IN (?1,?2)",[firstId,secondId]);
  db().query('DELETE FROM carts WHERE id IN (?1,?2)',[firstId,secondId]);
  await first.close();await second.close();
});
