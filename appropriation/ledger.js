import {workDay} from '../evidence/programmes.js';
import {checkCommit,checkPay} from '../evidence/facilities.js';
import {identifier,integer,requireThat,text} from '../review/rules.js';

export function balances(plan,events,through='9999-12-31') {
  const entries=new Map(Object.entries(plan.funds).map(([fund,limit])=>[
    fund,{fund,limit,held:0,paid:0,released:0,returned:0,free:limit},
  ]));
  for (const event of events) {
    if(!event.fund||event.day>=through) continue;
    const account=entries.get(event.fund);
    if(event.kind==='commit') account.held+=event.cents;
    if(event.kind==='pay') {
      account.held-=event.cents;
      account.paid+=event.cents;
    }
    if(event.kind==='release') {
      account.held-=event.cents;
      account.released+=event.cents;
    }
    if(event.kind==='return') {
      account.paid-=event.cents;
      account.returned+=event.cents;
    }
    account.free=account.limit-account.held-account.paid;
  }
  return [...entries.values()];
}

export function obligations(events) {
  const entries=new Map();
  for(const row of events) {
    if (!row.order) continue;
    if(row.kind==='commit') entries.set(row.order,{
      order:row.order,goal:row.goal,day:row.day,fund:row.fund,held:row.cents,paid:0,
      lastDay:row.day,facility:row.facility,
    });
    else {
      const item=entries.get(row.order);
      if(row.kind==='pay') {
        item.held-=row.cents;
        item.paid+=row.cents;
      }
      if(row.kind==='release') item.held-=row.cents;
      if(row.kind==='return') item.paid-=row.cents;
      if(row.facility) item.facility=row.facility;
      item.lastDay=row.day;
    }
  }
  return entries;
}

export function outgoing(plan,events,kind,input,today,options={}) {
  const order=identifier(input.order,'资金单');
  const existing=obligations(events).get(order);
  const day=workDay(plan,input.day,today);
  const cents=integer(input.cents,1,99999999,'金额');
  const note=text(input.note,'资金用途');
  const facility=options.facility;
  if(kind==='commit') {
    requireThat(!existing,'duplicate_order','资金单已登记');
    const known=plan.goals.find(row=>row.id===input.goal);
    const link=facility?facility.link(plan.id,input.goal,input.facility):null;
    requireThat(known||link,'goal','找不到该成果项',404);
    const fund=known?.fund??link.participants.find(row=>row.project===plan.id)?.fund;
    requireThat(fund,'agreement_fund','找不到分担资金池',422);
    const account=balances(plan,events).find(row=>row.fund===fund);
    requireThat(account,'balance','找不到该项目资金池',422);
    requireThat(cents<=account.free,'balance','剩余资金额度不足',409,{available:account.free});
    if(link&&link.goal===input.goal) checkCommit(link,plan.id,fund,cents,facility);
    return {kind,order,day,cents,note,goal:known?.id??input.goal,fund,
      ...(link?{facility:link.agreement}:{})};
  }
  requireThat(existing,'missing_order','找不到该资金单',404);
  requireThat(day>=existing.lastDay,'order_date','资金动作日期早于该单的上一步',422);
  const maximum=kind==='return'?existing.paid:existing.held;
  requireThat(cents<=maximum,'order_balance','资金单剩余可办理金额不足',409,{available:maximum});
  if(kind==='pay') {
    if(existing.facility&&facility) {
      const agreement=facility.agreement(existing.facility);
      requireThat(agreement,'missing_agreement','找不到该资金单的共用设施协定',404);
      if(existing.goal===agreement.goal) checkPay(agreement,plan.id,cents,facility);
    }
    const gate=facility?.gates(plan.id).get(existing.goal)?.find(row=>!row.state.ready);
    requireThat(!gate,'facility_not_ready','前置共用设施尚未就绪，暂不能结算拨付',409,
      gate?{agreement:gate.agreement.agreement,goal:existing.goal}:{});
  }
  return {kind,order,day,cents,note,goal:existing.goal,fund:existing.fund,
    ...(existing.facility?{facility:existing.facility}:{})};
}

export function inWindow(events,from,through) {
  return events.filter(row=>row.fund&&row.day>=from&&row.day<through);
}
