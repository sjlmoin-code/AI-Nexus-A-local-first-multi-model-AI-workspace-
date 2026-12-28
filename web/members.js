'use strict';

// A debate invitation applies to the whole batch. Other modes keep their
// existing balanced starting positions if the draft later becomes a debate.
function pickParticipants(d,side){
 const models=availableModels(),limit=8-d.seats.length;
 const duel=d.mode==='duel';
 if(limit<=0||duel&&!['pro','con'].includes(side))return;
 const title=duel?(side==='pro'?'为正方添加模型':'为反方添加模型'):'添加模型';
 const picked=new Set();
 modal(title,`<div class="seat-picker">
   <div class="row"><input type="search" id="seat-search" placeholder="搜索模型" aria-label="搜索模型">
   <output aria-live="polite"></output></div>
   <div class="seat-list">${models.map(m=>`<label class="seat-choice">
    <input type="checkbox" value="${e(m.id)}">${modelMark(m)}
    <span translate="no"><b>${e(m.name)}</b><small>${e(m.model||m.provider)}${models.some(x=>x!==m&&x.name===m.name&&x.model===m.model)?' · '+e(m.id.slice(-6)):''}</small></span>
    ${badge(classNames[m.category])}</label>`).join('')}</div>
   <small id="seat-hint"></small>
   </div>`,()=>{
    if(!picked.size||picked.size>limit||d!==discussionDraft())return false;
    const ids=[...picked];ids.forEach(selectedModel);
    const before=snapshotDraft(d),first=d.seats.length;
    for(const id of ids){
     const role='';
     const initial=duel?side:(d.seats.filter(s=>s.side==='pro').length>d.seats.length/2?'con':'pro');
     d.seats.push({model:id,role,side:initial})
    }
    if(!duel&&!customSpeechLimit.has(d))d.speeches=Math.max(Number(d.speeches),d.seats.length);
    rememberDraft(d,before);paint();
    requestAnimationFrame(()=>focusSeat(first))
 },duel?(side==='pro'?'加入正方':'加入反方'):'确认添加');
 const search=$('#seat-search'),choices=[...dlg.querySelectorAll('.seat-choice')];
 function update(){
  const term=search.value.trim().toLowerCase();
  const chosen=d.seats.map(s=>s.model).filter(Boolean).concat([...picked]);
  let visible=0;
  choices.forEach((el,i)=>{
   const box=el.querySelector('input'),m=models[i];
   el.hidden=![m.name,m.model,m.provider,m.type,providerAliases[m.type],classNames[m.category]].join(' ').toLowerCase().includes(term);
   if(!el.hidden)visible++;
   box.disabled=!box.checked&&(picked.size>=limit||chosen.some(id=>(id==='mock')!==(box.value==='mock')))
  });
  dlg.querySelector('output').textContent=(d.seats.length+picked.size)+' / 8';
  dlg.querySelector('button.primary').disabled=!picked.size;
  $('#seat-hint').textContent=tr(!visible?'没有匹配的模型':'按勾选顺序入席，可再次添加同一模型。')
 }
 for(const row of choices)row.querySelector('input').onchange=ev=>{
  if(ev.target.checked)picked.add(ev.target.value);else picked.delete(ev.target.value);
  update()
 };
 search.oninput=update;
 update();search.focus()
}

function deleteModelButton(m){
 if(m.builtin&&!m.enabled&&!m.has_key&&!m.instruction&&!Object.keys(m.chat_defaults||{}).length&&['mock','codex'].includes(m.id))return '';
 return btn('deleteModel','','trash-2','bare tile-delete',m.id,'删除模型')
}
function deleteModel(id){
 const m=S.models.find(row=>row.id===id);
 if(!m)return;
 const note=m.managed?'将移除本地接入，保留已下载的模型文件。':
  m.builtin?'将清除本机配置和已保存的密钥，内置入口恢复为停用状态。':
  '将从所有项目移除此配置和本机保存的密钥。供应商处的密钥仍然有效。';
 modal('删除模型',`<section class="remove-config">
   <div class="row">${modelMark(m)}<div translate="no"><b>${e(modelTitle(m))}</b><br><small>${e(m.provider)} · ${e(m.model)}</small></div></div>
   <p>${note}</p><small>对话、任务和费用记录保留。引用此模型的工作流需要重新选人。</small>
 </section>`,async()=>{
   await api('delete-model',{id,revision:m.revision,confirmed:true});
   await reload(true);
   const groupsToClean=[...selections.values(),...[...previousSelections.values()].map(entry=>entry.list)];
   for(const group of groupsToClean)for(const k of Object.keys(group))group[k]=group[k].filter(mid=>mid!==id);
   for(const entry of homeInputs.values()){
    entry.multi=entry.multi?.filter(mid=>mid!==id);
    if(entry.id===id){entry.id=entry.multi?.[0]||'';entry.chosen=!!entry.id}
   }
   for(const map of [chatSettings,chatDrafts])for(const k of map.keys())if(k.endsWith('/new/'+id))map.delete(k);
   const drafts=new Set([draft,...[...parkedDiscussions.values()].map(p=>p.draft),...[...groupDrafts.values()].map(t=>t.draft)]);
   for(const d of drafts)if(d){
    if(draftUndo.get(d)?.value.seats.some(s=>s.model===id))clearDraftUndo(d);
    d.seats=d.seats.filter(s=>s.model!==id)
   }
   for(const team of groupDrafts.values()){
    const i=team.ids.indexOf(id);
    if(i<0)continue;
    team.ids.splice(i,1);
    if(i<team.proCount)team.proCount--
   }
   if(activeChat===id)activeChat='';
   if(pickedModel===id)pickedModel='';
   modelSearch='';shelf='all';
   go('use');toast('已删除模型')
 },'确认删除');
 dlg.querySelector('button.primary').classList.add('confirm-delete');
 dlg.querySelector('form>.row:last-child [data-a=close]').focus()
}
