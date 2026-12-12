import {card,el,field,form,h,input,list,money,p,select} from './dom.js';

export async function render(host,head,task) {
  const rows=await task.query('facilities');
  if(task.signal.aborted) return;
  const choices=(head.programmes??[]).filter(row=>row.id!==head.id);
  const funds=Object.entries(head.funds??{}).map(([key,value])=>({id:key,title:key+' · '+money(value)}));

  function syncDownstream() {
    const partner=choices.find(row=>(row.id===document.querySelector('form[data-form="agree"] [name="partner"]')?.value));
    const control=document.querySelector('form[data-form="agree"] [name="downstream"]');
    if(!control) return;
    control.replaceChildren(...((partner?.goals??[]).map(item=>
      el('option',{value:item.id},partner.name+' · '+item.title))));
  }
  const register=card(h(3,'登记共用前置设施协定'),
    form(values=>task.submit('agree',{...values,
      cap:Number(values.cap),threshold:Number(values.threshold),
      leadLimit:Number(values.leadLimit),partnerLimit:Number(values.partnerLimit),
      downstream:[values.downstream],
    }),'登记协定','data-agree',
      field('协定编号',input('agreement',{pattern:'[a-z][a-z0-9\\-]*',maxlength:44})),
      field('实物成果编号',input('goal',{pattern:'[a-z][a-z0-9\\-]*',maxlength:44})),
      field('实物成果名称',input('title',{maxlength:60})),
      field('计量单位',input('unit',{maxlength:6,value:'处'})),
      field('受益项目',select('partner',choices.map(row=>({id:row.id,title:row.name})))),
      field('受制约的下游成果项',select('downstream',[])),
      field('前置就绪门槛',input('threshold',{type:'number',min:1,value:1})),
      field('核定总造价上限（分）',input('cap',{type:'number',min:1,max:99999999})),
      field('主办资金池',select('leadFund',funds)),
      field('受益资金池',input('partnerFund',{maxlength:20,value:'partner'})),
      field('主办分担限额（分）',input('leadLimit',{type:'number',min:1,max:99999999})),
      field('受益分担限额（分）',input('partnerLimit',{type:'number',min:1,max:99999999})),
      field('发生日期',input('day',{type:'date',value:'2026-08-10'})),
      field('协定说明',input('note',{maxlength:100,value:'共建共用前置设施'}))));
  const partnerControl=register.querySelector('[name="partner"]');
  partnerControl.addEventListener('change',syncDownstream);
  syncDownstream();

  const entries=rows.map(row=>[
    h(4,row.title+' · '+row.agreement),
    p((row.lead===head.id?'主办':'受益')+' · 总造价上限 '+money(row.cap)),
    p('就绪 '+(row.ready?'是':'否')+'（'+row.amount+' / '+row.threshold+'）',
      {'data-facility-row':row.agreement,class:row.ready?'muted':'error'}),
    p('下游成果项 '+row.downstream.join('、'),{class:'muted'}),
    p((row.usage?.projects??[]).map(item=>
      item.project+' 已承诺 '+money(item.committed)+' · 净支付 '+money(item.paid)).join('；'),
    {class:'muted'}),
  ]);

  host.replaceChildren(h(3,'共用前置设施',{'data-facilities':true}),
    card(h(4,'已登记协定'),entries.length?list(entries):p('尚未登记共用前置设施协定。')),
    register);
}
