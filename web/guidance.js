'use strict';

// Keep draft context in the project and team that supplied it.
const fromHome=new WeakMap(),parkedDiscussions=new Map(),draftUndo=new WeakMap(),customSpeechLimit=new WeakSet();
function changeDraftProject(id){
 if(id===project)return;
 if(draft&&projectObj())parkedDiscussions.set(project,{draft,activeTeam});
 project=id;
 const parked=parkedDiscussions.get(id);
 parkedDiscussions.delete(id);
 if(parked)({draft,activeTeam}=parked);
 else initialize()
}
function forgetMissingProjects(){
 const live=new Set(['local',...records('project').map(p=>p.id)]);
 for(const id of parkedDiscussions.keys())if(!live.has(id))parkedDiscussions.delete(id)
}
function snapshotDraft(d){
 return {value:structuredClone(d),manual:customSpeechLimit.has(d)}
}
function rememberDraft(d,prior){
 if(JSON.stringify(d)!==JSON.stringify(prior.value))draftUndo.set(d,prior)
}
function clearDraftUndo(d){
 draftUndo.delete(d);
 $('.discussion [data-a=undoDraft]')?.remove()
}
function restoreDraft(d){
 const prior=draftUndo.get(d);
 if(!prior)return;
 clearDraftUndo(d);
 if(activeTeam)activeTeam.draft=prior.value;else draft=prior.value;
 if(prior.manual)customSpeechLimit.add(prior.value);
 paint();$('#question')?.focus()
}
function resetDiscussion(d){
 const prior=snapshotDraft(d);
 if(activeTeam)activeTeam.draft=teamDefaults(activeTeam);
 else initialize();
 rememberDraft(discussionDraft(),prior)
}
function submittedDraft(owner,team,d,snapshot){
 if(JSON.stringify(d)!==snapshot)return;
 const home=fromHome.get(d);
 if(home&&home.entry.text===home.text&&d.question===home.text)home.entry.text='';
 const local=owner===project,parked=parkedDiscussions.get(owner);
 if(team){
  if(team.draft!==d)return;
  groupDrafts.delete(team.key);
  if(local&&activeTeam===team)activeTeam=null;
  if(parked?.activeTeam===team)parked.activeTeam=null
 }else{
  if(local&&draft===d)draft=blankDiscussion();
  if(parked?.draft===d)parkedDiscussions.delete(owner)
 }
 draftStore.flush()
}
function meetingProblem(d){
 if(!d.seats.length)return {message:'请选择模型',target:'[data-a=add]'};
 const bad=d.seats.findIndex(s=>!model(s.model).ready||!allowedModel(model(s.model)));
 if(bad>=0)return {message:'所选席位未就绪，请先配置或更换模型',target:'.seat[data-i="'+bad+'"] .modelsel'};
 if(d.seats.some(s=>s.model==='mock')&&d.seats.some(s=>s.model!=='mock'))
  return {message:'离线演练不能与真实模型混用',target:'.seat .modelsel'};
 if(d.mode==='duel'&&(!['pro','con'].every(side=>d.seats.some(s=>s.side===side))))
  return {message:'请选择至少一名正方和一名反方',target:'.side-select'};
 return null
}
function meetingPreview(d){
 const duel=d.mode==='duel',n=Number(duel?d.rounds:d.speeches);
 const valid=Number.isInteger(n)&&n>=1&&n<=(duel?50:100);
 const plan=previewTools(d);
 const extra=d.mode==='work'?plan.calls:0;
 const count=valid?(duel?n*2:n+extra):'—';
 updateEstimate(d,count,plan);
 const problem=meetingProblem(d)||plan.issue;
 const start=$('footer [data-a=start]');
 if(start){start.disabled=!!problem||!valid;start.dataset.disabled=String(start.disabled)}
 const estimate=$('#meeting-calls'),note=$('#meeting-note');
 if(estimate)estimate.textContent=d.seats.length?count:'—';
 if(note){
  const warning=valid&&!duel&&n<d.seats.length?'发言次数少于席位数，部分 AI 将不会发言。':'';
  note.textContent=d.seats.length?(problem?.message||warning):'';
  note.hidden=!note.textContent
 }
}
function positionSeats(d){
 if(d.mode!=='duel')return;
 const rows={pro:0,con:0};
 $$('.seatgrid .seat').forEach((card,i)=>{
  const side=d.seats[i].side;
  card.dataset.side=side;
  card.style.setProperty('--side-row',String(1+(++rows[side])))
 });
 for(const side of ['pro','con']){
  const counter=$('.side-head[data-side="'+side+'"] small');
  if(counter){
   counter.textContent=rows[side];
   counter.parentElement.querySelector('.side-add').disabled=d.seats.length>=8
  }
 }
}
function meetingRoster(d){
 const members=d.seats.map((seat,i)=>{
  const m=model(seat.model);
  const label=d.mode==='duel'?(seat.side==='pro'?'正方':'反方'):'';
  return `<button type="button" class="bare roster-line" data-a="findSeat" data-v="${i}">
   <span class="roster-letter">${String.fromCharCode(65+i)}</span>${m.id?modelMark(m):icon('circle-alert')}
   <span translate="no">${e(m.name||tr('请选择模型'))}</span>
   ${label?`<small data-side="${seat.side==='pro'?'pro':'con'}">${label}</small>`:''}</button>`
 }).join('');
 return '<div class="roster">'+members+'</div>'
}
function focusSeat(i){
 const card=$('.seat[data-i="'+Number(i)+'"]');
 if(!card)return;
 $('main').classList.remove('inspect');
 card.scrollIntoView({block:'center'});
 card.querySelector('.modelsel')?.focus({preventScroll:true})
}
