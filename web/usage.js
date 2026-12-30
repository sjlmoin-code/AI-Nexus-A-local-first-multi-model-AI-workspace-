'use strict';

// A planning range for a full run, never a quotation or an account balance.
// Work has known owners. Chat interventions and debate switches can change speakers.
function planQuote(d,plan=previewTools(d)){
 const duel=d.mode==='duel',work=d.mode==='work',n=Number(duel?d.rounds:d.speeches);
 const turns=duel?2*n:n,people=d.seats.length,extra=work?plan.calls:0;
 const count=turns+extra,workers=work?plan.workers.length:0;
 const out={people,count,turns,workers,results:extra-workers};
 if(!people||!Number.isInteger(n)||n<1||n>(duel?50:100)||plan.issue)return {...out,count:null};
 const tokens=Number(d.tokens||outputControl.qualityLimit(d.quality));
 const unit=m=>{
  if(m.id==='mock'||m.managed)return 0;
  if(!m.ready||['codex','xai'].includes(m.type)||m.id==='codex'||m.input_rate==null||m.output_rate==null||!Number.isFinite(tokens))return null;
  return (4000*m.input_rate+tokens*m.output_rate)/1e6
 };
 const models=d.seats.map(s=>model(s.model)),prices=models.map(unit);
 if(prices.includes(null))return {...out,subscription:models.every(m=>m.id==='codex')};
 const files=work?plan.workers.reduce((sum,r)=>sum+(1+r.tasks.length)*unit(r.m),0):0;
 return {...out,low:turns*Math.min(...prices)+files,high:turns*Math.max(...prices)+files}
}
function rangeText(q){
 if(q.high==null)return q.subscription?'消耗订阅额度':'暂无法估算';
 return q.high===q.low?money(q.high):money(q.low)+' – '+money(q.high)
}
function feeItem(title,value){
 return '<span class="fee-item"><span>'+e(title)+'</span> <b>'+e(value)+'</b></span>'
}
function billingBreakdown(d){
 const q=planQuote(d);
 if(!q.count)return '';
 return '<div class="call-plan">'+feeItem('最多调用次数',q.count)+feeItem('讨论发言',q.turns)+
   (q.workers?feeItem('规划分工',q.workers)+feeItem('制作成果',q.results):'')+
   feeItem('预估费用',rangeText(q))+
   '<small>按每次输入 4000 Token 和输出上限估算，实际依用量结算。</small></div>'
}
function updateEstimate(d,count,plan){
 if(!$('#fee-sample'))return;
 $('#overview-count').textContent=d.mode==='duel'?d.rounds:d.speeches;
 const q=planQuote(d,plan),price=rangeText(q);
 $('#fee-sample').innerHTML=!q.count?'':(q.high!=null?'<small>按每次输入 4000 Token 和输出上限估算，实际依用量结算。</small><br>':'')+'<b>'+e(price)+'</b>';
 const bar=$('#start-cost');
 if(!bar)return;
 const over=q.low!=null&&q.low>Number(d.budget??1);
 bar.innerHTML=!q.people?'<small>'+(d.mode==='duel'?'在正方和反方分别添加模型，每方至少一位。':'点击「添加模型」选择参与者，可一次选择多个。')+'</small>':
   '<button class="bare cost-brief" data-a="costDetails" type="button" title="费用与时限">'+
    feeItem('参与者',q.people)+feeItem('最多调用次数',q.count??'—')+
    (q.count?feeItem('预估费用',price):'')+feeItem('预算上限',money(d.budget??1))+'</button>'+
    (over?'<small class="gold">估算高于预算，可能中途暂停。</small>':'')
}
function usageTotals(t){
 const sums={estimated:0,reconciled:0,pending:0,reserved:0,subscription:0,unknown:0};
 for(const r of t.usage||[]){
  if(r.status==='subscription')sums.subscription++;
  else if(['pending','reserved'].includes(r.status))sums[r.status]+=Number(r.hold||0);
  else if(r.amount!=null)sums[r.status==='reconciled'?'reconciled':'estimated']+=Number(r.amount);
  else if(r.status!=='mock')sums.unknown++
 }
 sums.used=sums.estimated+sums.reconciled+sums.pending+sums.reserved;
 return sums
}
function usageBreakdown(t){
 const v=usageTotals(t);
 return '<div class="call-plan">'+feeItem('预算上限',money(t.spec.budget??1))+feeItem('按用量估算',money(v.estimated))+
  feeItem('已核销',money(v.reconciled))+feeItem('预留中',money(v.reserved))+feeItem('待核金额',money(v.pending))+
  (v.subscription?feeItem('订阅调用',v.subscription):'')+(v.unknown?feeItem('金额未知',v.unknown):'')+
  '<small>实际费用以供应商账单为准。</small></div>'
}
function costButton(t){
 const total=usageTotals(t),limit=Number(t.spec.budget??1);
 const routes=Object.values(t.spec.tool_plan?.routes||{});
 const extra=routes.reduce((n,r)=>n+(r.tasks?.length?1+r.tasks.length:r.task?2:0),0);
 const planned=t.kind==='meeting'?(t.spec.mode==='duel'?2*t.spec.rounds:t.spec.speeches+extra):0;
 const count=t.usage?.length||0;
 const labels=feeItem('调用次数',planned&&planned>=count?count+' / '+planned:count)+
   (count&&total.subscription===count?feeItem('订阅调用',count):feeItem('API 占用',money(total.used)+' / '+money(limit)))+
   (total.pending?feeItem('待核金额',money(total.pending)):'')+(total.reserved?feeItem('预留中',money(total.reserved)):'');
 return '<button class="bare live-cost" type="button" data-a="showUsage" data-v="'+e(t.id)+'" title="费用明细">'+labels+'</button>'
}
