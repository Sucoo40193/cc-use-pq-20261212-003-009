import {goal,programme,workDay} from './programmes.js';
import {latest} from './journal.js';
import {identifier,integer,requireThat,text} from '../review/rules.js';

// A shared front facility is recorded once, in the lead project's history.
// The beneficiary holds cost-sharing orders and self-check evidence only;
// its dependent outcomes are gated by the lead's readiness proof.
export function agreementsFrom(histories) {
  const found=[];
  for(const events of Object.values(histories)) {
    for(const event of events) {
      if(event.kind==='agree') found.push(event);
    }
  }
  return found.sort((left,right)=>
    left.sequence-right.sequence||left.agreement.localeCompare(right.agreement));
}

export function agreementsFor(agreements,id) {
  return agreements.filter(row=>row.lead===id||row.partner===id);
}

export function participant(agreement,id) {
  return agreement.participants.find(row=>row.project===id);
}

export function planWithFacilities(plan,agreements) {
  const added=agreements.filter(agreement=>agreement.lead===plan.id);
  const gated=agreements.filter(agreement=>agreement.partner===plan.id);
  if(!added.length&&!gated.length) return plan;
  const goals=plan.goals.map(row=>{
    const lead=added.find(agreement=>agreement.goal===row.id);
    if(lead) return {...row,facility:lead.agreement,shared:true};
    const downstream=gated.find(agreement=>agreement.downstream.includes(row.id));
    if(downstream) return {...row,facility:downstream.agreement,shared:true};
    return row;
  });
  const present=new Set(goals.map(row=>row.id));
  for(const agreement of added) {
    if(present.has(agreement.goal)) continue;
    const share=participant(agreement,agreement.lead);
    goals.push({
      id:agreement.goal,title:agreement.title,unit:agreement.unit,
      target:agreement.threshold,assignee:'works',fund:share?.fund,
      facility:agreement.agreement,shared:true,
    });
    present.add(agreement.goal);
  }
  for(const agreement of gated) {
    if(present.has(agreement.goal)) continue;
    const share=participant(agreement,plan.id);
    goals.push({
      id:agreement.goal,title:agreement.title,unit:agreement.unit,
      target:agreement.threshold,assignee:'works',fund:share?.fund,
      facility:agreement.agreement,shared:true,costOnly:true,
    });
    present.add(agreement.goal);
  }
  return {...plan,goals};
}

export function readiness(agreement,leadEvents) {
  const active=latest(leadEvents).filter(row=>row.goal===agreement.goal&&row.kind!=='void');
  const amount=active.reduce((sum,row)=>sum+row.amount,0);
  // A valid readiness proof exists only once the lead registers enough checked quantity.
  const proofs=active.reduce((list,row)=>{
    if(row.confirmed===false) return list;
    return list.concat(row.proof);
  },[]);
  return {
    agreement:agreement.agreement,
    ready:amount>=agreement.threshold&&proofs.length>0,
    amount,
    threshold:agreement.threshold,
    proofs,
  };
}

export function usage(agreement,histories) {
  const projects=new Map(agreement.participants.map(row=>[row.project,{
    project:row.project,fund:row.fund,limit:row.limit,committed:0,paid:0,
  }]));
  for(const row of agreement.participants) {
    const account=projects.get(row.project);
    for(const event of histories[row.project]??[]) {
      if(event.facility!==agreement.agreement||!event.order||event.goal!==agreement.goal) continue;
      if(event.kind==='commit') account.committed+=event.cents;
      if(event.kind==='release') account.committed-=event.cents;
      if(event.kind==='pay') account.paid+=event.cents;
      if(event.kind==='return') account.paid-=event.cents;
    }
  }
  const rows=[...projects.values()];
  return {
    projects:rows,
    committed:rows.reduce((sum,row)=>sum+Math.max(0,row.committed),0),
    paid:rows.reduce((sum,row)=>sum+Math.max(0,row.paid),0),
  };
}

export function inScope(agreement,project,goalId) {
  if(project===agreement.lead) return agreement.goal===goalId;
  return project===agreement.partner&&
    (agreement.goal===goalId||agreement.downstream.includes(goalId));
}

export function facilityContext(agreements,histories) {
  return {
    agreements,
    histories,
    agreement:id=>agreements.find(row=>row.agreement===id),
    agreementsFor:project=>agreementsFor(agreements,project),
    readiness:agreement=>readiness(agreement,histories[agreement.lead]??[]),
    usage:agreement=>usage(agreement,histories),
    link(project,goalId,requested) {
      if(requested!==undefined&&requested!==null&&requested!=='') {
        const id=identifier(requested,'共用设施协定');
        const found=agreements.find(row=>row.agreement===id);
        requireThat(found,'missing_agreement','找不到该共用设施协定',404);
        requireThat(inScope(found,project,goalId),'agreement_scope','该成果项不属于此共用设施协定',422);
        return found;
      }
      const candidates=agreements.filter(row=>inScope(row,project,goalId));
      requireThat(candidates.length<=1,'agreement_ambiguous','多个协定涉及该成果项，请指定共用设施协定',422);
      return candidates[0]??null;
    },
    gates(project) {
      const result=new Map();
      for(const agreement of agreements) {
        if(agreement.partner!==project) continue;
        const state=readiness(agreement,histories[agreement.lead]??[]);
        for(const goalId of agreement.downstream) {
          const list=result.get(goalId)??[];
          list.push({agreement,state});
          result.set(goalId,list);
        }
      }
      return result;
    },
  };
}

export function checkCommit(agreement,project,fund,cents,context) {
  const share=participant(agreement,project);
  requireThat(share,'agreement_party','该项目不在此共用设施协定中',422);
  requireThat(share.fund===fund,'agreement_fund','该成果项的资金池与分担资金池不一致',422);
  const state=context.usage(agreement);
  const own=state.projects.find(row=>row.project===project);
  requireThat(Math.max(0,own.paid)<=share.limit,'share_limit','本方净支付已超出分担限额',409,
    {available:Math.max(0,share.limit-own.paid)});
  requireThat(own.committed+cents<=share.limit,'share_limit','共担承诺超出本方分担限额',409,
    {available:Math.max(0,share.limit-own.committed)});
  requireThat(state.committed+cents<=agreement.cap,'cap_limit','跨项目共担承诺超出核定总造价上限',409,
    {available:Math.max(0,agreement.cap-state.committed)});
}

export function checkPay(agreement,project,cents,context) {
  const share=participant(agreement,project);
  requireThat(share,'agreement_party','该项目不在此共用设施协定中',422);
  const state=context.usage(agreement);
  const own=state.projects.find(row=>row.project===project);
  requireThat(own.paid+cents<=share.limit,'share_limit','净支付超出本方分担限额',409,
    {available:Math.max(0,share.limit-own.paid)});
  requireThat(state.paid+cents<=agreement.cap,'cap_limit','跨项目净支付超出核定总造价上限',409,
    {available:Math.max(0,agreement.cap-state.paid)});
}

function list(value) {
  if(Array.isArray(value)) return value;
  if(typeof value==='string') return value.split(/[\s,、;；]+/).filter(Boolean);
  return [];
}

function sharesOf(input,leadId,partnerId) {
  if(Array.isArray(input.participants)) {
    return input.participants.map(row=>({
      project:identifier(row.project,'参与项目'),
      fund:row.fund?text(row.fund,'资金池',20):undefined,
      limit:integer(row.limit??row.share??row.cents,1,99999999,'分担限额'),
    }));
  }
  if(input.shares&&typeof input.shares==='object'&&!Array.isArray(input.shares)) {
    return Object.entries(input.shares).map(([project,value])=>({
      project:identifier(project,'参与项目'),
      fund:value&&typeof value==='object'?text(value.fund,'资金池',20):undefined,
      limit:integer(value&&typeof value==='object'?value.limit:value,1,99999999,'分担限额'),
    }));
  }
  const found=[];
  if(input.leadLimit!==undefined||input.leadShare!==undefined) {
    found.push({project:leadId,fund:input.leadFund,
      limit:integer(input.leadLimit??input.leadShare,1,99999999,'分担限额')});
  }
  if(input.partnerLimit!==undefined||input.partnerShare!==undefined) {
    found.push({project:partnerId,fund:input.partnerFund,
      limit:integer(input.partnerLimit??input.partnerShare,1,99999999,'分担限额')});
  }
  requireThat(found.length===2,'agreement_share','请登记各参与项目的分担限额',422);
  return found;
}

export function agreementEntry(leadPlan,input,today,context) {
  const id=identifier(input.agreement??input.facility??input.id,'共用设施协定');
  requireThat(!context?.agreement(id),'agreement_exists','该共用设施协定已登记',409);
  const partnerId=identifier(input.partner??input.beneficiary,'受益项目');
  const partnerPlan=programme(partnerId);
  requireThat(partnerId!==leadPlan.id,'agreement_party','主办项目与受益项目不能相同',422);
  const goalId=identifier(input.goal??input.outcome,'实物成果');
  const known=leadPlan.goals.find(row=>row.id===goalId);
  const title=text(input.title??known?.title,'实物成果名称');
  const unit=input.unit?text(input.unit,'计量单位',10):(known?.unit??'处');
  const threshold=integer(input.threshold??input.readyAt??known?.target??1,1,999999,'前置就绪门槛');
  const cap=integer(input.cap??input.totalCap??input.capCents,1,99999999,'核定总造价上限');
  const downstream=[...new Set(list(input.downstream??input.goals??input.downstreamGoals).map(value=>
    identifier(value,'下游成果项')))];
  requireThat(downstream.length,'agreement_goals','请选择受前置设施制约的下游成果项',422);
  for(const value of downstream) goal(partnerPlan,value);
  const leadFund=text(input.leadFund??input.fund??known?.fund??Object.keys(leadPlan.funds)[0],'资金池',20);
  requireThat(Object.hasOwn(leadPlan.funds,leadFund),'agreement_fund','找不到主办项目资金池',422);
  const partnerFund=text(input.partnerFund??goal(partnerPlan,downstream[0]).fund,'资金池',20);
  requireThat(Object.hasOwn(partnerPlan.funds,partnerFund),'agreement_fund','找不到受益项目资金池',422);
  for(const value of downstream) {
    requireThat(goal(partnerPlan,value).fund===partnerFund,'agreement_fund',
      '下游成果项须使用同一受益资金池',422);
  }
  if(known) requireThat(known.fund===leadFund,'agreement_fund','实物成果的资金池与分担资金池不一致',422);
  const shares=sharesOf(input,leadPlan.id,partnerId).map(row=>({
    ...row,fund:row.fund??(row.project===leadPlan.id?leadFund:partnerFund),
  }));
  const projects=new Set(shares.map(row=>row.project));
  requireThat(projects.size===2&&projects.has(leadPlan.id)&&projects.has(partnerId),
    'agreement_party','分担项目须为主办项目与受益项目',422);
  const expected=new Map([[leadPlan.id,leadFund],[partnerId,partnerFund]]);
  for(const share of shares) {
    requireThat(share.fund===expected.get(share.project),'agreement_fund',
      '分担资金池与项目资金池不一致',422);
    requireThat(share.limit<=cap,'agreement_share','分担限额不能高于核定总造价上限',422);
  }
  const day=workDay(leadPlan,input.day??today,today);
  const note=text(input.note??'共用前置设施协定','协定说明');
  return {
    kind:'agree',agreement:id,goal:goalId,title,unit,threshold,
    lead:leadPlan.id,partner:partnerId,downstream,cap,
    participants:shares.sort((left,right)=>left.project===leadPlan.id?-1:1),
    day,note,
  };
}

export function agreementView(event,context) {
  const state=context.readiness(event);
  const used=context.usage(event);
  return {
    ...event,ready:state.ready,amount:state.amount,proofs:state.proofs,
    usage:used,
  };
}
