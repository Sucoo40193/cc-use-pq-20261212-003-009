import {card,h,list,money,p} from './dom.js';

function sign(value) {
  return value>0?'+'+value:String(value);
}

export function renderDifference(host,data) {
  const rows=data.goals.map(row=>[h(4,row.title),
    p('签发 '+row.published+' / 现行 '+row.current+' '+row.unit),
    p('变化 '+sign(row.change)+' '+row.unit,{'data-change':row.id}),
    p('签发净支付 '+money(row.publishedPaid)+' / 现行 '+money(row.currentPaid))]);
  const accounts=data.accounts.map(row=>[h(4,row.name),
    p('当期净支付 '+money(row.original)+' → '+money(row.current)),
    p('现行待付 '+money(row.retained)+' · 可用 '+money(row.available))]);
  const shared=(data.facilities??[]).map(row=>[h(4,row.title+' · '+row.agreement),
    p((row.side==='lead'?'本方主办':'本方受益')+' · 就绪 '+(row.ready?'是':'否')+
      '（'+row.amount+' / '+row.threshold+'）',{class:row.ready?'muted':'error'}),
    p('跨项目承诺 '+money(row.committed)+' · 净支付 '+money(row.paid),{class:'muted'})]);
  const review=(data.facilityReview??[]).map(row=>[h(4,'跨项目复核 · '+row.title),
    p(row.text,{'data-facility-alert':row.agreement,role:'alert',class:'error'}),
    p('受影响成果项 '+row.affectedGoals.join('、'),{class:'muted'}),
    p('受影响凭证 '+row.affectedProofs.join('、'),{class:'muted'})]);
  host.replaceChildren(h(3,'签发后差异',{'data-difference':data.window}),
    p('签发工作版 '+data.initialRevision+' · 现行工作版 '+data.currentRevision),
    ...(review.length?[card(h(3,'跨项目复核提示'),list(review))]:[]),
    h(4,'成果数量'),list(rows),
    ...(shared.length?[h(4,'共用前置设施'),list(shared)]:[]),
    h(4,'资金净额'),list(accounts));
}
