'use strict';

// A position identifies a seat. A single profile may occupy several positions.
function editDuelNode(n,onSave){
 const scope=project,sides=['pro','con'];
 const choices=()=>new Map(availableModels().map(m=>[m.id,m]));
 const original=(n.models||[]).map((id,i)=>({id,side:n.sides?.[i]})).filter(s=>s.id);
 const copy=()=>original.map(s=>({...s}));
 const text=n.text??'',rounds=n.rounds??1;
 let seats=copy(),picked='',drag=null;
 const action=(key,label,glyph)=>`<button type="button" class="bare" data-fd="${key}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;
 const profile=m=>`${modelMark(m)}<strong translate="no" title="${e(modelTitle(m))}">${e(m.name)}</strong>`;
 const pool=[...choices().values()].map(m=>`<button type="button" draggable="true" data-fd="pick"
  data-model="${e(m.id)}" aria-pressed="false">${profile(m)}${icon('grip-vertical')}</button>`).join('');
 const html=`<div class="flow-duel">
  <div class="fd-bar"><h3>可用模型</h3><span class="space"></span>
   <button type="button" data-fd="import">${icon('users')}<span>带入「模型使用」的分组</span></button>
   <button type="button" data-fd="reset" class="bare">${icon('rotate-ccw')}<span>重置</span></button>
  </div>
  <div class="fd-pool">${pool||'<small>当前项目没有可用的模型，请检查项目授权。</small>'}</div>
  <div class="fd-bar"><small>拖入模型或点选后加入一方。同一模型可以担任多个席位。</small>
   <span class="fd-count"></span><button type="button" data-fd="clear" class="bare">清空席位</button></div>
  <div class="fd-sides"></div>
  <small class="fd-help" role="status" aria-live="polite"></small>
  <div class="fd-fields">
   ${field('text','节点指令',text,'area','maxlength="8000"')}
   ${field('rounds','辩论回合数',rounds,'number','required min="1" max="50" step="1"')}
  </div>
 </div>`;
 function invalid(list,complete=true){
  if(project!==scope)return '当前项目已切换，请重新打开节点。';
  if(list.length>8)return '辩论最多 8 个席位。';
  const ready=choices();
  if(list.some(s=>!ready.has(s.id)))return '有模型不可用，请移除或重新选择。';
  if(list.some(s=>s.id==='mock')&&list.some(s=>s.id!=='mock'))return '不能混用模拟和真实模型。';
  if(list.some(s=>!sides.includes(s.side)))return '辩论席位必须选择正方或反方';
  if(complete&&sides.some(side=>!list.some(s=>s.side===side)))return '请选择至少一名正方和一名反方';
  return ''
 }
 modal('辩论节点',html,a=>{
  const issue=invalid(seats),count=Number(a.rounds);
  if(issue){draw(issue);return false}
  if(!Number.isInteger(count)||count<1||count>50){warn('辩论回合限 1 至 50 轮');return false}
  return onSave({text:a.text,models:seats.map(s=>s.id),sides:seats.map(s=>s.side),rounds:count})
 },'保存',true);
 const root=dlg.querySelector('.flow-duel'),board=root.querySelector('.fd-sides');
 const save=dlg.querySelector('form > .row:last-child .primary');
 function warn(message){
  root.querySelector('.fd-help').textContent=message
 }
 function draw(message='',focus=-1){
  const ready=choices(),issue=invalid(seats);
  const scroll=[...board.querySelectorAll('.fd-list')].map(el=>el.scrollTop);
  board.innerHTML=sides.map(side=>{
   const pro=side==='pro',label=pro?'正方':'反方';
   const rows=seats.map(({id,side:group},i)=>{
    if(group!==side)return '';
    const m=ready.get(id);
    return `<div class="fd-seat" draggable="true" data-model="${e(id)}" data-index="${i}">
     <small>${i+1}</small>${m?profile(m):icon('circle-alert')+'<small>未就绪</small>'}
     <div class="fd-actions">
      ${action('move',pro?'移到反方':'移到正方',pro?'arrow-right':'arrow-left')}
      ${action('remove','移除席位','x')}
     </div>
    </div>`
   }).filter(Boolean);
   return `<section data-fd-side="${side}" aria-label="${label}">
    <div class="fd-caption"><b>${label}</b><small>${rows.length}</small></div>
    <div class="fd-list">${rows.join('')}</div>
    <button type="button" data-fd="add">${icon('plus')}<span>${pro?'加入正方':'加入反方'}</span></button>
   </section>`
  }).join('');
  lucide.createIcons({root:board});
  board.querySelectorAll('.fd-list').forEach((el,i)=>el.scrollTop=scroll[i]||0);
  root.querySelector('.fd-count').textContent=seats.length+' / 8';
  save.disabled=!!issue;
  warn(message||issue);
  if(focus>=0)board.querySelector('[data-index="'+focus+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'})
 }
 function pick(id){
  picked=id;
  for(const opt of root.querySelectorAll('[data-fd=pick]'))opt.setAttribute('aria-pressed',String(opt.dataset.model===id));
  warn(invalid(seats))
 }
 function replace(list,focus=-1){
  const problem=invalid(list,false);
  if(problem)return warn(problem);
  seats=list;draw('',focus)
 }
 function add(id,side){
  if(!id){
   root.querySelector('[data-fd=pick]')?.focus();
   return warn('请先选择可用的模型')
  }
  pick(id);
  replace([...seats,{id,side}],seats.length)
 }
 function move(index,side){
  if(!seats[index]||seats[index].side===side)return;
  seats[index]={...seats[index],side};draw('',index)
 }
 root.addEventListener('click',ev=>{
  const button=ev.target.closest('[data-fd]'),zone=ev.target.closest('[data-fd-side]');
  const seat=ev.target.closest('.fd-seat'),index=Number(seat?.dataset.index);
  if(!button){
   if(zone&&!seat)add(picked,zone.dataset.fdSide);
   return
  }
  switch(button.dataset.fd){
   case 'pick':return pick(button.dataset.model);
   case 'add':return add(picked,zone.dataset.fdSide);
   case 'move':return move(index,seats[index].side==='pro'?'con':'pro');
   case 'remove':seats.splice(index,1);return draw();
   case 'clear':seats=[];pick('');return draw();
   case 'reset':
    root.querySelector('[name=text]').value=text;
    root.querySelector('[name=rounds]').value=rounds;
    seats=copy();pick('');return draw();
   case 'import':{
    if(project!==scope)return warn('当前项目已切换，请重新打开节点。');
    const selected=groups();
    const list=sides.flatMap(side=>selected[side].map(id=>({id,side})));
    if(!list.length)return warn('请先在「模型使用」中选择正反方。');
    pick('');return replace(list)
   }
  }
 });
 // Only accept a drag that began in this editor, never IDs from another page.
 function clearDrag(){
  drag=null;
  root.querySelectorAll('.fd-dragging,.fd-over').forEach(el=>el.classList.remove('fd-dragging','fd-over'))
 }
 root.addEventListener('dragstart',ev=>{
  const source=ev.target.closest('[draggable=true]');
  if(!source||ev.target.closest('.fd-actions')){ev.preventDefault();return}
  drag=source.hasAttribute('data-index')?{index:Number(source.dataset.index)}:{id:source.dataset.model};
  ev.dataTransfer.effectAllowed=drag.id?'copy':'move';
  ev.dataTransfer.setData('application/x-nexus-duel','seat');
  source.classList.add('fd-dragging')
 });
 root.addEventListener('dragover',ev=>{
  if(!drag)return;
  const zone=ev.target.closest('[data-fd-side]');
  for(const el of board.children)el.classList.toggle('fd-over',el===zone);
  if(zone){ev.preventDefault();ev.dataTransfer.dropEffect=drag.id?'copy':'move'}
 });
 root.addEventListener('dragleave',ev=>{
  const zone=ev.target.closest('[data-fd-side]');
  if(zone&&!zone.contains(ev.relatedTarget))zone.classList.remove('fd-over')
 });
 root.addEventListener('drop',ev=>{
  if(!drag)return;
  ev.preventDefault();
  const side=ev.target.closest('[data-fd-side]')?.dataset.fdSide,source=drag;
  clearDrag();
  if(side)source.id?add(source.id,side):move(source.index,side)
 });
 root.addEventListener('dragend',clearDrag);
 draw()
}
