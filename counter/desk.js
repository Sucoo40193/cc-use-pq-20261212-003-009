import {DatabaseSync} from 'node:sqlite';
import {programme,directory,period,windows} from '../evidence/programmes.js';
import {draftEntry,latest,proofHistory} from '../evidence/journal.js';
import {balances,obligations,outgoing} from '../appropriation/ledger.js';
import {differences,printable,projection,publishReport} from '../review/periods.js';
import {requireThat} from '../review/rules.js';
import {
  agreementEntry,agreementView,agreementsFrom,facilityContext,planWithFacilities,
} from '../evidence/facilities.js';

import {statement,statementText,fundingQueue} from '../appropriation/statement.js';
import {summary as portfolio,comparePeriods} from '../review/portfolio.js';

const decode=row=>JSON.parse(row.value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value||typeof value!=='object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
}

export function counter(path,clock=()=>new Date()) {
  const db=new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS events (programme TEXT, sequence INTEGER, value TEXT NOT NULL, PRIMARY KEY(programme,sequence));
    CREATE TABLE IF NOT EXISTS reports (programme TEXT, period TEXT, value TEXT NOT NULL, PRIMARY KEY(programme,period));
    CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, signature TEXT NOT NULL, value TEXT NOT NULL);
  `);
  const readEvents=db.prepare('SELECT value FROM events WHERE programme=? ORDER BY sequence');
  const readReport=db.prepare('SELECT value FROM reports WHERE programme=? AND period=?');
  const listReport=db.prepare('SELECT value FROM reports WHERE programme=? ORDER BY period');
  const readReceipt=db.prepare('SELECT value,signature FROM receipts WHERE key=?');
  const saveEvent=db.prepare('INSERT INTO events VALUES (?,?,?)');
  const saveReport=db.prepare('INSERT INTO reports VALUES (?,?,?)');
  const saveReceipt=db.prepare('INSERT INTO receipts VALUES (?,?,?)');

  const events=id=>readEvents.all(id).map(decode);
  function histories() {
    return Object.fromEntries(directory().map(row=>[row.id,events(row.id)]));
  }
  function context(all) {
    const records=all??histories();
    return facilityContext(agreementsFrom(records),records);
  }
  const planOf=(id,ctx)=>planWithFacilities(programme(id),ctx.agreements);

  function report(id,window) {
    programme(id);
    period(window);
    const row=readReport.get(id,window);
    requireThat(row,'no_report','本期尚未签发',404);
    return decode(row);
  }

  function summary(id) {
    const all=histories();
    const ctx=context(all);
    const plan=planOf(id,ctx);
    return {id,name:plan.name,goals:plan.goals,periods:windows,revision:all[id].length,
      funds:plan.funds,
      programmes:directory().map(row=>{
        const other=programme(row.id);
        return {...row,funds:other.funds,
          goals:other.goals.map(item=>({id:item.id,title:item.title,fund:item.fund}))};
      }),
      facilities:ctx.agreementsFor(id).map(row=>agreementView(row,ctx)),
      issued:listReport.all(id).map(row=>decode(row).id)};
  }

  function evidence(id) {
    programme(id);
    return latest(events(id));
  }

  function finance(id) {
    const all=histories();
    const ctx=context(all);
    const plan=planOf(id,ctx);
    return {
      accounts:balances(plan,all[id]),
      orders:[...obligations(all[id]).values()],
      facilities:ctx.agreementsFor(id).map(row=>agreementView(row,ctx)),
      revision:all[id].length,
    };
  }

  function preview(id,window) {
    const all=histories();
    const ctx=context(all);
    const plan=planOf(id,ctx);
    return projection(plan,all[id],period(window),all[id].length,ctx);
  }

  function facilityGates(id) {
    programme(id);
    const all=histories();
    const ctx=context(all);
    return Object.fromEntries([...ctx.gates(id)].map(([goalId,rows])=>[goalId,rows.map(row=>({
      agreement:row.agreement.agreement,ready:row.state.ready,
      amount:row.state.amount,threshold:row.state.threshold,
    }))]));
  }

  function issue(id,action,key,input) {
    programme(id);
    requireThat(typeof key==='string'&&/^[\w-]{8,80}$/.test(key),
      'key','操作号格式不正确',400);
    const signature=JSON.stringify(canonical({id,action,input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior=readReceipt.get(key);
      if(prior) {
        requireThat(prior.signature===signature,'different_request','操作号已用于不同请求');
        db.exec('COMMIT');
        return {...decode(prior),reused:true};
      }
      const all=histories();
      const ctx=context(all);
      const plan=planOf(id,ctx);
      const history=all[id];
      requireThat(input.revision===history.length,'stale','工作版已改变，请重新读取',409,{revision:history.length});
      const today=clock().toISOString().slice(0,10);
      const sequence=history.length+1;
      let event;
      if(action==='issue') {
        requireThat(!readReport.get(id,input.period),'already_issued','该期间已有正式版本');
        const release=publishReport(plan,history,input.period,history.length,today,ctx);
        saveReport.run(id,input.period,JSON.stringify(release));
        event={kind:'issue',period:input.period};
      } else if(action==='agree') {
        event=agreementEntry(plan,input,today,ctx);
      } else if(['report','correct','void'].includes(action)) {
        event=draftEntry(plan,history,action,input,today,{facility:ctx});
      } else {
        requireThat(['commit','pay','release','return'].includes(action),'action','未知办理动作',404);
        event=outgoing(plan,history,action,input,today,{facility:ctx});
      }
      saveEvent.run(id,sequence,JSON.stringify({...event,sequence,recorded:today}));
      const output={programme:id,revision:sequence,action,proof:event.proof??null,
        order:event.order??null,period:event.period??null,agreement:event.agreement??null};
      saveReceipt.run(key,signature,JSON.stringify(output));
      db.exec('COMMIT');
      return {...output,reused:false};
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function published(periodId) {
    return portfolio(periodId,(id,window)=>{
      const row=readReport.get(id,window);
      return row?decode(row):undefined;
    });
  }

  function withContext(fn) {
    const all=histories();
    const ctx=context(all);
    return fn(ctx,all);
  }

  return {
    published,
    comparePublished:()=>comparePeriods(published('q4'),published('q3')),
    statement:(id,number)=>withContext((ctx,all)=>statement(planOf(id,ctx),all[id],number)),
    statementText:(id,number)=>withContext((ctx,all)=>
      statementText(statement(planOf(id,ctx),all[id],number))),
    queue:id=>withContext((ctx,all)=>fundingQueue(planOf(id,ctx),all[id])),
    directory,summary,evidence,finance,preview,report,issue,facilityGates,
    agreement:name=>withContext(ctx=>{
      const found=ctx.agreement(name);
      requireThat(found,'missing_agreement','找不到该共用设施协定',404);
      return agreementView(found,ctx);
    }),
    facilities:id=>withContext(ctx=>{
      programme(id);
      return ctx.agreementsFor(id).map(row=>agreementView(row,ctx));
    }),
    proof:(id,proof)=>{programme(id);return proofHistory(events(id),proof);},
    difference:(id,window)=>withContext(ctx=>{
      const prior=report(id,window);
      const current=projection(planWithFacilities(programme(id),ctx.agreements),
        events(id),period(window),events(id).length,ctx);
      return differences(prior,current,ctx);
    }),
    print:(id,window)=>printable(report(id,window)),
    close:()=>db.close(),
  };
}
