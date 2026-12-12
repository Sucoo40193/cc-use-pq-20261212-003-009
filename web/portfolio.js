import {query} from './api.js';
import {bar,button,card,h,list,money,p} from './dom.js';

function published(data) {
  const published=data.released.map(row=>[
    h(4,row.name),p(row.area+' · 签发 '+row.issued,{class:'muted'}),
    p('覆盖 '+row.covered+' / '+row.totalGoals+' 项 · 工作版 '+row.revision),
    p('本期实际支出 '+money(row.spent),{'data-portfolio-spent':row.id}),
  ]);
  const missing=data.missing.map(row=>[
    h(4,row.name),p(row.area+' · 等待报送',{class:'muted'}),
  ]);
  const funds=data.accounts.map(row=>[
    h(4,row.name),
    p('签发范围内额度 '+money(row.limit)),
    p('当期实付净额 '+money(row.net)+' · 期末待支付 '+money(row.held)),
  ]);
  const shared=(data.shared??[]).map(row=>[
    h(4,row.title+' · '+row.agreement),
    p('片区去重计入 · 主办 '+row.lead+' · 受益 '+row.partner,{'data-portfolio-shared':row.agreement}),
    p('总造价上限 '+money(row.cap)+' · 已承诺 '+money(row.committed)+' · 净支付 '+money(row.paid),
      {class:'muted'}),
  ]);
  return [
    h(3,data.window.title,{'data-portfolio-period':data.window.id}),
    p('已签发 '+data.counts.released+' / '+data.counts.all+' 个项目'),
    card(h(4,'已签发'),published.length?list(published):p('本期没有已签发的项目。')),
    card(h(4,'待报送'),missing.length?list(missing):p('本期项目均已签发。')),
    ...(shared.length?[card(h(4,'共用前置设施 · 片区去重'),list(shared))]:[]),
    card(h(4,'签发范围资金合计'),list(funds)),
  ];
}

function compareView(data) {
  const same=data.shared.map(row=>[
    h(4,row.name),p('达标成果 '+row.prior+' → '+row.current+' 项'),
    p('实际支出 '+money(row.priorSpent)+' → '+money(row.currentSpent),{class:'muted'}),
  ]);
  const changed=(rows)=>rows.length?rows.join('、'):'无';
  return [
    h(3,data.left+'对照'+data.right,{'data-portfolio-compare':true}),
    card(h(4,'两期均签发'),same.length?list(same):p('两期暂无共同已签发项目。')),
    p('共用实物成果两期分别去重计入 '+data.facilityCounts.prior+' / '+
      data.facilityCounts.current+' 项',{'data-facility-count':true,class:'muted'}),
    card(h(4,'仅本期签发'),p(changed(data.newReports))),
    card(h(4,'仅上期签发'),p(changed(data.absent))),
  ];
}

export function showPortfolio(host,signal) {
  const content=card();
  let running;
  async function open(period) {
    running?.abort();
    running=new AbortController();
    const active=AbortSignal.any([signal,running.signal]);
    content.textContent='正在读取签发情况…';
    const comparison=period==='compare';
    try {
      const value=await query('portfolio/'+period,{signal:active});
      if(!active.aborted) {
        content.replaceChildren(...(comparison?compareView(value):published(value)));
      }
    } catch(error) {
      if(!active.aborted) content.textContent=error.message;
    }
  }
  const options=[
    ['q3','查看三季度'],
    ['q4','查看四季度'],
    ['compare','比较两期报送'],
  ];
  host.replaceChildren(
    h(2,'片区报送进度',{'data-portfolio':true}),
    bar(...options.map(([id,title])=>button(title,()=>open(id),{'data-portfolio-choice':id}))),
    content,
  );
}
