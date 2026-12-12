import {byGoal} from '../evidence/journal.js';
import {fundNames,period} from '../evidence/programmes.js';
import {balances,inWindow} from '../appropriation/ledger.js';
import {participant} from '../evidence/facilities.js';
import {requireThat} from './rules.js';

function facilityRows(plan,context,scoped) {
  if(!context) return [];
  return context.agreementsFor(plan.id).map(agreement=>{
    const state=context.readiness(agreement);
    const used=context.usage(agreement);
    const participantRow=participant(agreement,plan.id);
    const side=agreement.lead===plan.id?'lead':'partner';
    const ownOrders=new Set((scoped??[])
      .filter(row=>row.facility===agreement.agreement&&row.order&&row.goal===agreement.goal)
      .map(row=>row.order));
    const ownSpend=(scoped??[]).reduce((sum,row)=>{
      if(!ownOrders.has(row.order)) return sum;
      if(row.kind==='pay') return sum+row.cents;
      if(row.kind==='return') return sum-row.cents;
      return sum;
    },0);
    return {
      agreement:agreement.agreement,title:agreement.title,side,
      lead:agreement.lead,partner:agreement.partner,
      goal:agreement.goal,downstream:agreement.downstream,
      cap:agreement.cap,share:participantRow?{...participantRow}:null,
      ready:state.ready,amount:state.amount,threshold:state.threshold,
      committed:used.committed,paid:used.paid,ownSpend,
      participants:used.projects,
    };
  });
}

export function projection(plan,events,window,revision,context) {
  const scoped=events.filter(row=>row.sequence<=revision);
  const groups=byGoal(scoped,window,revision,context);
  const spending=inWindow(scoped,window.from,window.through);
  const goals=plan.goals.filter(item=>!item.costOnly).map(item=>{
    const proof=groups.get(item.id)??[];
    const completed=proof.reduce((a,b)=>a+b.amount,0);
    const related=spending.filter(row=>row.goal===item.id);
    const paid=related.reduce((sum,row)=>sum+(row.kind==='pay'?row.cents:row.kind==='return'?-row.cents:0),0);
    return {id:item.id,title:item.title,unit:item.unit,target:item.target,completed,paid,
      proof:proof.map(row=>row.proof),
      ...(item.facility?{facility:item.facility,shared:true}:{}),
      ...(item.costOnly?{costOnly:true}:{})};
  });
  const attention=[];
  for(const row of goals) {
    if(!row.proof.length && row.paid>0) {
      attention.push({
        goal:row.id,title:row.title,reason:'payment_without_proof',
        text:'本期有净支付，尚未登记成果凭证',
      });
    }
    if(row.completed>row.target) {
      attention.push({
        goal:row.id,title:row.title,reason:'above_target',
        text:'核对确认值超过原目标，请复查覆盖范围',
      });
    }
  }
  if(context) {
    for(const [goalId,gates] of context.gates(plan.id)) {
      for(const {agreement,state} of gates) {
        if(state.ready) continue;
        const title=plan.goals.find(row=>row.id===goalId)?.title??goalId;
        attention.push({
          goal:goalId,title:title,reason:'facility_not_ready',agreement:agreement.agreement,
          text:'前置共用设施《'+agreement.title+'》尚未达到就绪门槛，本期自查不计入正式达标，结算拨付暂停',
        });
      }
    }
  }
  const starting=balances(plan,scoped,window.from);
  const ending=balances(plan,scoped,window.through);
  const accounts=ending.map((row,index)=>({...row,name:fundNames[row.fund],
    periodPaid:row.paid-starting[index].paid,periodHeld:row.held-starting[index].held,
  }));
  return {programme:plan.id,name:plan.name,window,revision,goals,accounts,attention,
    facilities:facilityRows(plan,context,scoped),
    coverage:goals.filter(row=>row.completed>=row.target).length};
}

export function publishReport(plan,events,reportId,revision,today,context) {
  const window=period(reportId);
  requireThat(today>=window.through,'active_period','本期结束后才能签发',409);
  const report=projection(plan,events,window,revision,context);
  requireThat(report.goals.some(row=>row.proof.length),'no_evidence','本期没有经登记的成果凭证');
  return {...report,id:reportId,issued:today};
}

export function differences(before,after,context) {
  requireThat(before.programme===after.programme&&before.window.id===after.window.id,
    'different_period','仅能比较同项目同期间的版本',422);
  const goals=after.goals.map(row=>{
    const old=before.goals.find(item=>item.id===row.id)??{
      completed:0,paid:0,
    };
    return {id:row.id,title:row.title,unit:row.unit,
      published:old.completed,current:row.completed,change:row.completed-old.completed,
      publishedPaid:old.paid,currentPaid:row.paid,paidChange:row.paid-old.paid,
      ...(row.facility?{facility:row.facility,shared:true}:{})};
  });
  const accounts=after.accounts.map(row=>{
    const old=before.accounts.find(item=>item.fund===row.fund)??{periodPaid:0};
    return {fund:row.fund,name:row.name,original:old.periodPaid,current:row.periodPaid,
      retained:row.held,available:row.free};
  });
  const review=[];
  if(context) {
    for(const agreement of context.agreementsFor(before.programme)) {
      const published=before.goals.flatMap(row=>row.proof);
      const affected=before.goals.filter(row=>
        row.shared&&row.facility===agreement.agreement&&row.proof.length);
      const downstream=before.programme===agreement.partner
        ? before.goals.filter(row=>agreement.downstream.includes(row.id)&&row.proof.length)
        : [];
      if(!affected.length&&!downstream.length) continue;
      const state=context.readiness(agreement);
      if(state.ready) continue;
      review.push({
        agreement:agreement.agreement,title:agreement.title,lead:agreement.lead,
        partner:agreement.partner,ready:false,amount:state.amount,threshold:state.threshold,
        publishedProofs:published.length,
        affectedGoals:[...new Set([...affected,...downstream].map(row=>row.id))],
        affectedProofs:[...new Set([...affected,...downstream].flatMap(row=>row.proof))],
        text:'跨项目复核：前置共用设施《'+agreement.title+'》已失效（有效查验 '+state.amount+
          ' / 门槛 '+state.threshold+'），已签发报告中的达标依据受冲击；后续期间依赖该设施的结算拨付已暂停，待主办项目补齐有效就绪凭证。',
      });
    }
  }
  return {window:after.window.id,programme:before.programme,issued:before.issued,
    initialRevision:before.revision,currentRevision:after.revision,goals,accounts,
    facilities:after.facilities??[],facilityReview:review};
}

export function printable(report) {
  const heading=[report.name+' · '+report.window.title,
    '数据截止版次 '+report.revision,'签发 '+report.issued,''];
  const lines=report.goals.map(row=>[
    row.title,row.completed+' / '+row.target+' '+row.unit,'期间净支付 '+String(row.paid/100)+' 元',
    '凭证 '+(row.proof.join('、')||'无'),
  ].join(' · '));
  const money=report.accounts.map(row=>[row.name,'额度 '+row.limit/100,'待支付 '+row.held/100,
    '累计实付 '+row.paid/100,'剩余 '+row.free/100].join(' · '));
  const shared=(report.facilities??[]).map(row=>[
    (row.side==='lead'?'主办':'受益')+'共用设施 '+row.title,
    '就绪 '+(row.ready?'是':'否')+'（'+row.amount+' / '+row.threshold+'）',
    '总造价上限 '+row.cap/100+' 元',
  ].join(' · '));
  return [...heading,...lines,'',...(shared.length?[...shared,'']:[]),...money,''].join('\n');
}
