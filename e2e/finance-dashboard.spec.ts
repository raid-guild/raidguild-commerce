import { test, expect, type Page } from '@playwright/test';

const overview = {
  events:[{id:'evt1',checkout_id:'chk1',kind:'payment_captured',amount_minor:3500,source:'shopify',created_at:'2026-11-25T10:00:00Z',checkout_mode:'live'},{id:'evt2',checkout_id:'chk2',kind:'payment_captured',amount_minor:500,source:'shopify',created_at:'2026-11-25T11:00:00Z',checkout_mode:'shopify_test'}],
  costs:[{id:'cost1',checkout_id:'chk1',checkout_mode:'live',category:'production',amount_minor:1800,status:'verified',evidence_ref:'invoice-1'},{id:'cost2',checkout_id:'chk1',checkout_mode:'live',category:'payment_fee',amount_minor:130,status:'unverified',evidence_ref:'payout-1'}],
  costCredits:[{id:'credit1',original_cost_id:'cost1',checkout_mode:'live',amount_minor:100,status:'unverified',evidence_ref:'supplier-credit',effective_on:null}],
  exceptions:[{code:'CHECKOUT_NEEDS_REVIEW',checkout_id:'chk3'},{code:'WEBHOOK_NEEDS_REVIEW',webhook_id:'wh1'}],
  physicalOrders:[{id:'chk1',productTitle:'RaidGuild Polo',variantTitle:'XL',provider:'printful',checkout_mode:'live',status:'paid',amount_minor:3500,shipping_minor:600,refunded_minor:0,refunded_shipping_minor:0,fulfillment_status:'unfulfilled',supplier_status:'pending',supplier_reference:null,tracking_reference:null,shopify_cancelled_at:null}],
  policies:[],statements:[{id:'stmt1',period_start:'2026-11-01',period_end:'2026-11-30',version:1,status:'draft',snapshot:{totals:{netSalesMinor:4100,productSalesMinor:3500,productRefundsMinor:0,buyerShippingCollectedMinor:600,buyerShippingRefundedMinor:0,feeBaseMinor:3500,verifiedCostsMinor:1800,adminFeeMinor:105,reserveMinor:0,payableMinor:2195},exceptions:[]}}],
  creatorAllocations:[{id:'alloc1',settlement_id:'stmt1',creator_ref:'creator-a',amount_minor:500,status:'proposed'}],
  collectibleGas:[],launchPolicyProposal:{status:'proposal',feeBasis:'net_product_sales_v1',feeBps:300,minimumFeeMinor:0,feeMode:'floor',reserveBps:0}
};

async function setup(page:Page,roles:string[]){
  const writes:{path:string;body:Record<string,unknown>}[]=[];
  let failRefresh=false;
  await page.route('**/api/v1/config',async route=>{const response=await route.fetch();const original=await response.json();await route.fulfill({json:{...original,mode:'preview',digitalPocEnabled:true}})});
  await page.route('**/api/v1/me',route=>route.fulfill({json:{roles,userId:'finance-user',portalAuthenticated:true,portalMember:false}}));
  await page.route('**/api/v1/finance/**',async route=>{
    const url=new URL(route.request().url());
    if(route.request().method()==='GET'&&url.pathname.endsWith('/overview')){
      if(failRefresh){await route.fulfill({status:503,json:{error:{code:'REFRESH_FAILED'}}});return}
      await route.fulfill({json:overview});return;
    }
    if(route.request().method()==='POST'){
      writes.push({path:url.pathname,body:JSON.parse(route.request().postData()||'{}')});
      await route.fulfill({json:{ok:true}});return;
    }
    await route.continue();
  });
  await page.goto('/finance');
  await expect(page.getByRole('heading',{name:'Commerce books'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Needs attention'})).toBeVisible();
  return {writes,failNextRefresh(){failRefresh=true}};
}

test('desktop navigation, filters, draft binding and finance payloads',async({page})=>{
  const {writes}=await setup(page,['finance_preparer','finance_approver']);
  await expect(page.getByRole('navigation',{name:'Finance sections'})).toBeVisible();
  await expect(page.getByText('Overview windows: 250 events, orders and costs; 100 statements')).toBeVisible();
  await page.screenshot({path:'test-results/finance-overview-desktop.png',fullPage:true});
  await page.getByRole('link',{name:'Activity'}).click();
  await expect(page).toHaveURL(/#activity$/);
  await page.getByLabel('Payment mode').selectOption('live');
  await expect(page.getByText('chk1 · live · shopify')).toBeVisible();
  await expect(page.getByText('chk2 · shopify test · shopify')).toHaveCount(0);
  await page.getByRole('button',{name:'Bind verified draft'}).click();
  await page.getByLabel('Verified Shopify DraftOrder GraphQL ID').fill('gid://shopify/DraftOrder/77');
  await page.locator('form').getByRole('button',{name:'Bind verified draft'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toEqual({path:'/api/v1/finance/checkouts/chk3/recover',body:{action:'bind_draft',draftId:'gid://shopify/DraftOrder/77'}});
  await page.getByRole('link',{name:'Costs'}).click();
  await page.getByRole('button',{name:'Credit this cost'}).click();
  await expect(page.getByLabel('Original verified cost ID')).toHaveValue('cost1');
  await page.getByLabel('Unique supplier credit reference').fill('credit-source-1');
  await page.getByLabel('Credit in cents').fill('250');
  await page.getByLabel('Evidence reference',{exact:true}).fill('credit-invoice-1');
  await page.getByRole('button',{name:'Record credit',exact:true}).last().click();
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1].body).toEqual({originalCostId:'cost1',sourceKey:'credit-source-1',amountMinor:250,evidenceRef:'credit-invoice-1'});
  await page.getByRole('link',{name:'Activity'}).click();
  await page.goBack();
  await expect(page).toHaveURL(/#costs$/);
  await expect(page.getByLabel('Unique supplier credit reference')).toHaveValue('credit-source-1');
  await page.screenshot({path:'test-results/finance-desktop.png',fullPage:true});
});

test('approver controls are isolated from preparer and Guild roles',async({page})=>{
  await setup(page,['finance_preparer']);
  await page.getByRole('link',{name:'Settlements'}).click();
  await expect(page.getByRole('button',{name:'Approve statement'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Choose period'})).toBeVisible();
  await page.getByRole('link',{name:'Costs'}).click();
  await expect(page.getByRole('button',{name:'Verify',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Record cost'})).toBeVisible();
  const guild=await page.context().newPage();
  await setup(guild,['guild_finance_approver']);
  await expect(guild.getByRole('link',{name:'Costs'})).toHaveCount(0);
  await expect(guild.getByRole('link',{name:'Creator payouts'})).toBeVisible();
  await guild.getByRole('link',{name:'Creator payouts'}).click();
  await expect(guild.getByRole('button',{name:'Approve allocation'})).toBeVisible();
  await expect(guild.getByRole('button',{name:'Propose allocation'})).toHaveCount(0);
  await guild.getByRole('link',{name:'Exports'}).click();
  await expect(guild.getByRole('link',{name:'Statements CSV'})).toBeVisible();
  await expect(guild.getByRole('link',{name:'Costs CSV'})).toHaveCount(0);
  await guild.goto('/finance#costs');
  await expect(guild).toHaveURL(/#overview$/);
});

test('combined roles keep Guild creator access and approver-only exceptions stay read-only',async({page})=>{
  await setup(page,['finance_approver','guild_finance_approver']);
  await expect(page.getByRole('link',{name:'Activity'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Creator payouts'})).toBeVisible();
  await page.goto('/finance#creators');
  await expect(page.getByRole('heading',{name:'RaidGuild creator allocations'})).toBeVisible();
  await page.getByRole('link',{name:'Activity'}).click();
  await expect(page.getByText('CHECKOUT NEEDS REVIEW',{exact:true})).toBeVisible();
  await expect(page.getByText('chk3',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Recheck Shopify'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Retry before draft'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Bind verified draft'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Replay webhook'})).toHaveCount(0);
});

test('failed refresh is reported after accepted write, not called Saved',async({page})=>{
  const state=await setup(page,['finance_preparer']);
  await page.getByRole('link',{name:'Settlements'}).click();
  await page.getByRole('button',{name:'Choose period'}).click();
  await page.getByLabel('Period start').fill('2026-11-01');
  await page.getByLabel('Period end').fill('2026-11-30');
  state.failNextRefresh();
  await page.getByRole('button',{name:'Prepare draft'}).click();
  await expect(page.locator('.finance-alert[role="alert"]')).toContainText('Saved, but the records could not be refreshed');
  expect(state.writes[0].body).toEqual({periodStart:'2026-11-01',periodEnd:'2026-11-30'});
});

test('supplier evidence and approved policy send exact typed payloads',async({page})=>{
  const {writes}=await setup(page,['finance_preparer','finance_approver']);
  await page.getByRole('link',{name:'Orders'}).click();
  await page.getByRole('button',{name:'Record supplier evidence'}).click();
  await page.locator('.finance-inline-form select').selectOption('supplier_shipped');
  await page.getByLabel('Supplier order, cancellation or tracking reference').fill('tracking-123');
  await page.getByLabel('Evidence note').fill('Supplier portal receipt');
  await page.getByRole('button',{name:'Record evidence'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toEqual({path:'/api/v1/finance/physical-orders/chk1/events',body:{kind:'supplier_shipped',reference:'tracking-123',detail:'Supplier portal receipt'}});
  await page.getByRole('link',{name:'Policies'}).click();
  await page.getByRole('button',{name:'Use launch terms in form'}).click();
  await page.getByLabel('Effective date').fill('2026-12-01');
  await page.getByLabel('Agreement approval reference').fill('signed-agreement-v1');
  await page.locator('form').getByRole('button',{name:'Record approved policy'}).click();
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1]).toEqual({path:'/api/v1/finance/policies',body:{effectiveFrom:'2026-12-01',feeBps:300,minimumFeeMinor:0,feeMode:'floor',feeBasis:'net_product_sales_v1',reserveBps:0,evidenceRef:'signed-agreement-v1'}});
});

test('390px finance selector has no horizontal overflow',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await setup(page,['finance_preparer','finance_approver']);
  await expect(page.getByRole('combobox',{name:/Finance section/})).toBeVisible();
  await page.getByRole('combobox',{name:/Finance section/}).selectOption('orders');
  await expect(page).toHaveURL(/#orders$/);
  await expect(page.getByText('RaidGuild Polo · XL')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/finance-mobile-390.png',fullPage:true});
});
