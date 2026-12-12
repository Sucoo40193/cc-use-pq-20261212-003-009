import {fundNames,period,programmes} from '../evidence/programmes.js';
import {requireThat} from './rules.js';

function sharedOf(record) {
  return (record.facilities??[]).map(row=>({...row}));
}

export function summary(periodId,readReport) {
  const window=period(periodId);
  const missing=[];
  const released=[];
  const funds=Object.keys(fundNames).map(id=>({
    id,name:fundNames[id],paid:0,held:0,limit:0,net:0,
  }));
  const shared=new Map();
  const counted=new Set();
  for(const plan of programmes) {
    const record=readReport(plan.id,window.id);
    if(!record) {
      missing.push({id:plan.id,name:plan.name,area:plan.area});
      continue;
    }
    const entries=record.accounts;
    let spent=0;
    for(const account of entries) {
      const target=funds.find(row=>row.id===account.fund);
      target.limit+=account.limit;
      target.paid+=account.paid;
      target.held+=account.held;
      target.net+=account.periodPaid;
      spent+=account.periodPaid;
    }
    let covered=record.coverage;
    for(const facility of sharedOf(record)) {
      // The physical outcome of one shared facility is counted once for the district,
      // even when both the lead and the beneficiary hold evidence for it.
      if(facility.side!=='lead'&&counted.has(facility.goal)&&record.goals.some(row=>
        row.id===facility.goal&&row.proof.length)) {
        covered=Math.max(0,covered-1);
      }
      counted.add(facility.goal);
      const prior=shared.get(facility.agreement);
      if(!prior||(prior.side!=='lead'&&facility.side==='lead')) {
        shared.set(facility.agreement,{...facility,projects:[facility.lead,facility.partner]});
      }
    }
    released.push({
      id:plan.id,name:plan.name,area:plan.area,
      issued:record.issued,covered,spent,totalGoals:record.goals.length,revision:record.revision,
    });
  }
  return {
    window,
    released,
    missing,
    counts:{released:released.length,missing:missing.length,all:programmes.length},
    accounts:funds,
    shared:[...shared.values()],
  };
}

export function comparePeriods(current,prior) {
  requireThat(current.window.id!==prior.window.id,'same_period','请选择不同期间',422);
  const common=new Set(prior.released.map(row=>row.id));
  const shared=current.released.filter(row=>common.has(row.id));
  const newReports=current.released.filter(row=>!common.has(row.id));
  const present=new Set(current.released.map(row=>row.id));
  const absent=prior.released.filter(row=>!present.has(row.id));
  const money=(report,id)=>{
    const row=report.released.find(item=>item.id===id);
    return row?{spent:row.spent??0,covered:row.covered}:null;
  };
  return {
    left:prior.window.title,
    right:current.window.title,
    shared:shared.map(row=>{
      const baseline=prior.released.find(old=>old.id===row.id);
      return {id:row.id,name:row.name,prior:baseline.covered,current:row.covered,
        difference:row.covered-baseline.covered,
        priorSpent:baseline.spent??0,currentSpent:row.spent??0};
    }),
    newReports:newReports.map(row=>row.name),
    absent:absent.map(row=>row.name),
    // Each shared physical outcome appears once per district, never once per project.
    facilityCounts:{
      prior:new Set((prior.shared??[]).map(row=>row.goal)).size,
      current:new Set((current.shared??[]).map(row=>row.goal)).size,
    },
    facilities:shared.map(row=>row.id).filter(id=>money(current,id)).map(id=>({
      id,prior:money(prior,id),current:money(current,id),
    })),
  };
}
