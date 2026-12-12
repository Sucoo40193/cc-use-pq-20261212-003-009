import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page,lab,model,origin) {
  const get=selector=>page.locator(selector);
  const click=selector=>get(selector).click();
  const see=selector=>get(selector).waitFor({state:'visible'});
  const session='harbour';
  async function revision(value) {
    await see('[data-project="harbour"][data-revision="'+value+'"]');
    assert.equal(model.summary(session).revision,value);
  }
  const formOf=marker=>page.locator('form[data-form="'+marker.replace(/^\[data-|\]$/g,'')+'"]');
  async function submit(marker,inputs) {
    const form=formOf(marker);
    for(const [name,value] of Object.entries(inputs)) {
      const control=form.locator('[name="'+name+'"]');
      if(await control.evaluate(node=>node.tagName==='SELECT')) await control.selectOption(value);
      else await control.fill(value);
    }
    await click(marker);
  }
  async function select(marker,name,value) {
    await formOf(marker).locator('[name="'+name+'"]').selectOption(value);
  }
  await page.goto(origin);
  await see('[data-open="harbour"]');
  await page.waitForLoadState('networkidle');
  const initial=await lab.metrics();

  lab.boundary('evidence');
  await click('[data-open="harbour"]');
  await see('[data-evidence]');
  await submit('[data-report]',{proof:'ramp-a',amount:'3',note:'入口第一轮查验'});
  await revision(1);

  lab.boundary('finance');
  await click('[data-view="finance"]');
  await see('[data-finance]');
  await submit('[data-commit]',{order:'ramp-fund',cents:'40000',note:'通道施工费用'});
  await revision(2);
  await click('[data-pay="ramp-fund"]');
  const endpoint=origin+'/api/programme/harbour/actions/pay';
  let requests=0;
  await page.route(endpoint,async route=>{
    if(requests++) return route.continue();
    const response=await route.fetch();
    assert.equal(response.status(),201);
    await route.abort('failed');
  });
  await submit('[data-money-submit]',{cents:'28000',note:'初期已支付'});
  await page.getByText('暂未收到操作回执。').waitFor();
  assert.equal(model.finance(session).accounts[0].paid,28000);
  await page.getByRole('button',{name:'重试同一操作'}).click();
  await page.getByText('原回执已取回。').waitFor();
  await revision(3);
  await page.unroute(endpoint);
  assert.equal(model.finance(session).accounts[0].paid,28000);

  lab.boundary('statement');
  await click('[data-statement-open="ramp-fund"]');
  await see('[data-statement="ramp-fund"]');
  const ledger=model.statement(session,'ramp-fund');
  assert.deepEqual(ledger.entries.map(row=>[row.kind,row.held,row.paid]),
    [['commit',40000,0],['pay',12000,28000]]);
  const [fundDownload]=await Promise.all([
    page.waitForEvent('download'),page.getByRole('link',{name:'下载往来凭据'}).click(),
  ]);
  const fundingSlip=await readFile(await fundDownload.path(),'utf8');
  assert.ok(fundingSlip.includes('待支付（分）12000'));

  lab.boundary('preview');
  await click('[data-view="periods"]');
  await click('[data-period="q3"]');
  await see('[data-preview="q3"]');
  assert.equal(model.preview(session,'q3').goals[0].completed,3);
  await click('[data-issue="q3"]');
  await revision(4);

  lab.boundary('report');
  await click('[data-issued="q3"]');
  await see('[data-report="q3"]');
  const [download]=await Promise.all([
    page.waitForEvent('download'),page.getByRole('link',{name:'下载正式记录'}).click(),
  ]);
  const slip=await readFile(await download.path(),'utf8');
  const recorded=model.report(session,'q3');
  assert.ok(slip.includes('3 / 4 处'));
  assert.equal(recorded.revision,3);
  assert.equal(recorded.goals[0].paid,28000);

  lab.boundary('proof');
  await click('[data-view="evidence"]');
  await click('[data-proof="ramp-a"]');
  await see('[data-timeline="ramp-a"]');
  await submit('[data-correct]',{amount:'2',note:'复核时排除重复通道'});
  await revision(5);
  assert.deepEqual(model.report(session,'q3'),recorded);
  assert.equal(model.proof(session,'ramp-a').length,2);

  lab.boundary('difference');
  await click('[data-view="periods"]');
  await click('[data-delta="q3"]');
  await see('[data-difference="q3"]');
  assert.match(await get('[data-change="ramp"]').textContent(),/-1/);
  assert.equal(model.difference(session,'q3').goals[0].change,-1);
  assert.equal(model.print(session,'q3'),slip);
  lab.boundary('portfolio');
  await click('#portfolio');
  await see('[data-portfolio]');
  await click('[data-portfolio-choice="q3"]');
  await see('[data-portfolio-period="q3"]');
  assert.deepEqual(model.published('q3').counts,{released:1,missing:2,all:3});
  await click('[data-portfolio-choice="compare"]');
  await see('[data-portfolio-compare]');
  assert.deepEqual(model.comparePublished().absent,[recorded.name]);

  const shared=await walkShared(page,model,lab,{get,click,see,submit,select,origin});
  await page.waitForLoadState('networkidle');
  return {initial,end:await lab.metrics(),requests:lab.rows(),
    result:{issued:recorded,delta:model.difference(session,'q3'),finance:model.finance(session),ledger,fundingSlip,slip,shared}};
}

async function goalCount(page,id) {
  return page.locator('[data-goal-result="'+id+'"]').textContent();
}

async function walkShared(page,model,lab,ui) {
  const {get,click,see,submit,select} = ui;
  const agreement='link-base';
  lab.boundary('agreement');
  await click('[data-open="harbour"]');
  await see('[data-evidence]');
  await click('[data-view="facilities"]');
  await see('[data-facilities]');
  await select('[data-agree]','partner','market');
  await select('[data-agree]','downstream','meter');
  await submit('[data-agree]',{
    agreement,goal:'linkway',title:'连廊配电导引基座',unit:'处',
    threshold:'2',cap:'90000',leadFund:'public',partnerFund:'partner',
    leadLimit:'60000',partnerLimit:'20000',day:'2026-08-10',note:'共建共用前置设施',
  });
  await see('[data-facility-row="'+agreement+'"]');
  assert.equal(model.summary('harbour').revision,6);

  // The beneficiary tries to share cost and to settle before the base is ready.
  lab.boundary('share');
  await click('[data-open="market"]');
  await see('[data-evidence]');
  await click('[data-view="finance"]');
  await see('[data-finance]');
  await submit('[data-commit]',{order:'base-share',goal:'linkway',cents:'10000',
    day:'2026-08-11',note:'受益分担'});
  await page.locator('[data-project="market"][data-revision="1"]').waitFor();
  await submit('[data-commit]',{order:'meter-settle',goal:'meter',cents:'4000',
    day:'2026-08-11',note:'计量点结算'});
  await page.locator('[data-project="market"][data-revision="2"]').waitFor();
  await click('[data-pay="meter-settle"]');
  await submit('[data-money-submit]',{cents:'4000',day:'2026-08-12',note:'结算'});
  await page.getByText('前置共用设施尚未就绪').waitFor();
  assert.equal(model.finance('market').accounts.find(row=>row.fund==='partner').paid,0);

  // The beneficiary records its self-check; it is not yet formal completion.
  await click('[data-view="evidence"]');
  await see('[data-evidence]');
  await submit('[data-report]',{proof:'meter-self',goal:'meter',amount:'3',
    day:'2026-08-13',note:'自查记录'});
  await page.locator('[data-project="market"][data-revision="3"]').waitFor();
  await click('[data-view="periods"]');
  await click('[data-period="q3"]');
  await see('[data-preview="q3"]');
  assert.equal(await goalCount(page,'meter'),'0 / 3 处');
  assert.equal(model.preview('market','q3').goals.find(row=>row.id===('meter'))?.completed,0);

  // The lead registers the readiness proof and the gate opens.
  lab.boundary('ready');
  await click('[data-open="harbour"]');
  await see('[data-evidence]');
  await submit('[data-report]',{proof:'base-ok',goal:'linkway',amount:'2',
    day:'2026-08-14',note:'基座查验'});
  await page.locator('[data-project="harbour"][data-revision="7"]').waitFor();
  await click('[data-view="finance"]');
  await see('[data-finance]');
  await submit('[data-commit]',{order:'base-lead',goal:'linkway',cents:'40000',
    day:'2026-08-14',note:'主办施工'});
  await page.locator('[data-project="harbour"][data-revision="8"]').waitFor();

  // The beneficiary pays its share and signs the quarter.
  lab.boundary('beneficiary');
  await click('[data-open="market"]');
  await see('[data-evidence]');
  await click('[data-view="finance"]');
  await see('[data-finance]');
  await click('[data-pay="meter-settle"]');
  await submit('[data-money-submit]',{cents:'4000',day:'2026-08-15',note:'结算'});
  await page.locator('[data-project="market"][data-revision="4"]').waitFor();
  assert.equal(model.finance('market').accounts.find(row=>row.fund==='partner').paid,4000);
  await click('[data-view="periods"]');
  await click('[data-period="q3"]');
  await see('[data-preview="q3"]');
  assert.equal(await goalCount(page,'meter'),'3 / 3 处');
  await click('[data-issue="q3"]');
  await page.locator('[data-project="market"][data-revision="5"]').waitFor();
  const frozen=model.report('market','q3');
  await click('[data-issued="q3"]');
  await see('[data-report="q3"]');
  const [download]=await Promise.all([
    page.waitForEvent('download'),page.getByRole('link',{name:'下载正式记录'}).click(),
  ]);
  const slip=await readFile(await download.path(),'utf8');
  assert.ok(slip.includes('3 / 3 处'));
  assert.equal(await goalCount(page,'meter'),'3 / 3 处');

  // A failed re-test on the lead side voids the base after the beneficiary signed.
  lab.boundary('reversal');
  await click('[data-open="harbour"]');
  await see('[data-evidence]');
  await click('[data-proof="base-ok"]');
  await see('[data-timeline="base-ok"]');
  await submit('[data-void]',{note:'负载复测不合格'});
  await page.locator('[data-project="harbour"][data-revision="9"]').waitFor();
  // Pay out and refund part of the lead's share; the frozen beneficiary report must not move.
  await click('[data-view="finance"]');
  await see('[data-finance]');
  await click('[data-pay="base-lead"]');
  await submit('[data-money-submit]',{cents:'20000',day:'2026-08-16',note:'基座付款'});
  await page.locator('[data-project="harbour"][data-revision="10"]').waitFor();
  await click('[data-return="base-lead"]');
  await submit('[data-money-submit]',{cents:'5000',day:'2026-12-10',note:'部分退款'});
  await page.locator('[data-project="harbour"][data-revision="11"]').waitFor();
  await click('[data-open="market"]');
  await see('[data-evidence]');
  await click('[data-view="periods"]');
  await click('[data-delta="q3"]');
  await page.locator('[data-facility-alert="'+agreement+'"]').waitFor({state:'visible'});
  const alert=page.locator('[data-facility-alert="'+agreement+'"]');
  await alert.waitFor({state:'visible'});
  assert.match(await alert.textContent(),/跨项目复核/);
  assert.deepEqual(model.report('market','q3'),frozen);
  assert.equal(model.print('market','q3'),slip);

  // New settlements on the dependent outcome are blocked until the base is restored.
  await click('[data-view="finance"]');
  await see('[data-finance]');
  await submit('[data-commit]',{order:'meter-later',goal:'meter',cents:'2000',
    day:'2026-10-02',note:'后续结算'});
  await page.locator('[data-project="market"][data-revision="6"]').waitFor();
  await click('[data-pay="meter-later"]');
  await submit('[data-money-submit]',{cents:'1000',day:'2026-10-03',note:'后续'});
  await page.getByText('前置共用设施尚未就绪').waitFor();

  // The district counts the shared outcome once and adds each project's real spend.
  lab.boundary('district');
  await click('#portfolio');
  await see('[data-portfolio]');
  await click('[data-portfolio-choice="q3"]');
  await see('[data-portfolio-period="q3"]');
  await see('[data-portfolio-shared="'+agreement+'"]');
  const district=model.published('q3');
  assert.equal(district.shared.length,1);
  assert.equal(district.shared[0].agreement,agreement);
  assert.equal(district.released.find(row=>row.id==='market').covered,1);
  return {agreement,district,frozen,slip};
}

