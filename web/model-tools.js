'use strict';
// The browser previews the routing. Only the service can grant permissions.
function toolNames(){
 return {...defaultFormats,materials:'读取引用资料',source:'读取项目源码',search:'联网检索',tests:'运行受限测试',write:'写回项目文件'}
}
function toolEditor(m){
 const names=toolNames(),policy=m.permissions||{},modes=policy.tools||S.tool_defaults;
 const cell=(k,action,on,disabled=false)=>`<label title="${e(tr(names[k])+' · '+tr(action))}">
  <input type="checkbox" aria-label="${e(tr(names[k])+' · '+tr(action))}" ${on?'checked':''} ${disabled?'disabled':''}></label>`;
 const group=(title,keys)=>`<div class="rights-group"><div class="rights-line rights-header">
  <b>${title}</b><span>允许</span><span>需确认</span><span>优先</span></div>
  ${keys.map(k=>{
    const allow=modes[k]!=='off',locked=['write','tests'].includes(k);
    const preferred=policy.preferred?.includes(k);
    return `<div class="rights-line" data-tool="${k}">
     <span>${names[k]}</span>${cell(k,'允许',allow)}${cell(k,'需确认',modes[k]==='ask',locked||!allow)}
     ${locked||['source','materials'].includes(k)?'<small>—</small>':cell(k,'优先',preferred,!allow)}</div>`
  }).join('')}</div>`;
 return `<details class="tool-editor"><summary>${icon('shield-check')}<span>工具与权限</span><small class="rights-count"></small></summary>
  <div class="tool-content">
  <small>优先分配给擅长此工具的模型。需确认的操作会暂停等待你批准，即使已开启自动执行。</small>
  ${group('Work 交付',Object.keys(defaultFormats))}
  ${group('讨论与检索',['materials','search'])}
  <small>仅限已授权的引用资料。联网只发送你填写的检索词。</small>
  ${group('工程任务',['source','tests','write'])}
  <small>项目授权仍然有效。编写代码需开启 Python 代码包。运行测试和写回始终需要确认。</small>
  <small>未接入 Blender 和外部视频生成服务。</small>
  </div></details>`
}
function readTools(){
 const tools={},preferred=[];
 for(const row of dlg.querySelectorAll('[data-tool]')){
  const [allow,ask,first]=row.querySelectorAll('input');
  tools[row.dataset.tool]=!allow.checked?'off':ask.checked?'ask':'allow';
  if(allow.checked&&first?.checked)preferred.push(row.dataset.tool)
 }
 return {tools,preferred}
}
function bindToolEditor(){
 const root=dlg.querySelector('.tool-editor');
 function update(){
  for(const row of root.querySelectorAll('[data-tool]')){
   const [allow,ask,first]=row.querySelectorAll('input');
   const locked=['tests','write'].includes(row.dataset.tool);
   ask.disabled=!allow.checked||locked;
   if(locked)ask.checked=allow.checked;
   if(first)first.disabled=!allow.checked;
   row.classList.toggle('tool-off',!allow.checked)
  }
  const modes=Object.values(readTools().tools);
  root.querySelector('.rights-count').textContent=modes.filter(v=>v!=='off').length+' / '+modes.length
 }
 root.onchange=update;update()
}
function workTools(d){
 return `<div class="routing-panel">
 <details class="work-search" ${d.work_query?'open':''}><summary>${icon('search')}<span>联网检索</span><small>可选</small></summary>
 ${field('work_query','仅将此处的检索词发往外部搜索服务',d.work_query||'','text','maxlength="200"')}
 </details>
 <div class="tool-preview" aria-live="polite"></div></div>`
}
function bindWorkTools(d){
 const input=$('[name=work_query]'),details=input.closest('details');
 input.oninput=()=>{d.work_query=input.value;meetingPreview(d)};
 details.ontoggle=()=>{
  if(details.isConnected&&!details.open){input.value='';d.work_query='';meetingPreview(d)}
 }
}
function routeTags(route){
 const jobs=route.tasks||(route.task?[route.task]:[]);
 const tags=jobs.map(k=>'<span>'+e(tr(toolNames()[k]))+'</span>'+
  ((route.checks?route.checks.includes(k):route.confirm)?badge(tr('需确认'),'warn'):'')).join('');
 return (tags||'<span>'+tr('仅讨论')+'</span>')+(route.search?badge(tr('联网检索'),'green'):'')
}
// Mirror tool_policy.distribute for a live preview. The server recomputes it on submission.
function distributeWork(formats,pools){
 const owner=new Map(),assigned=new Map();
 function place(key,seen){
  const busy=new Set([...owner.values()].map(r=>r.s.model));
  const rank=r=>2*Number(assigned.has(r))+Number(busy.has(r.s.model));
  for(const r of [...pools[key]].sort((a,b)=>rank(a)-rank(b))){
   if(seen.has(r))continue;
   seen.add(r);
   if(!assigned.has(r)||place(assigned.get(r)[0],seen)){
    assigned.set(r,[key]);owner.set(key,r);return true
   }
  }
  return false
 }
 const ordered=[...formats].sort((a,b)=>pools[a].length-pools[b].length);
 for(const k of ordered)place(k,new Set());
 for(const k of ordered)if(!owner.has(k)&&pools[k].length){
  const r=[...pools[k]].sort((a,b)=>assigned.get(a).length-assigned.get(b).length)[0];
  assigned.get(r).push(k);owner.set(k,r)
 }
 return owner
}
function previewTools(d){
 const rows=d.seats.map(s=>({m:model(s.model),s})),formats=deliveryKeys(d);
 const rule=(r,k)=>r.m.permissions?.tools?.[k]||S.tool_defaults[k];
 function choose(k,pool){
  const ok=pool.filter(r=>rule(r,k)!=='off'),preferred=ok.filter(r=>r.m.permissions?.preferred?.includes(k));
  return preferred.length?preferred:ok
 }
 const pools=Object.fromEntries(formats.map(k=>[k,choose(k,rows)]));
 const missing=formats.filter(k=>!pools[k].length);
 const owners=formats.length>1?distributeWork(formats,pools):null;
 for(const r of rows){
  r.tasks=formats.filter(k=>owners?owners.get(k)===r:pools[k].includes(r));
  if(!r.tasks.length&&!formats.includes('text')&&rule(r,'text')!=='off')r.tasks.push('text');
  r.checks=r.tasks.filter(k=>rule(r,k)==='ask');
  r.confirm=!!r.checks.length
 }
 const ready=rows.filter(r=>r.tasks.length),research=d.mode==='work'&&d.work_query?.trim();
 const researcher=research&&choose('search',ready)[0];
 if(researcher)researcher.search=true;
 const box=$('.tool-preview');
 if(box&&d.mode==='work'){
  box.innerHTML=rows.map((r,i)=>`<div class="route-line">${modelMark(r.m)}<b translate="no">${String.fromCharCode(65+i)} · ${e(r.m.name)}</b>
   ${routeTags(r)}${r.search&&rule(r,'search')==='ask'?badge(tr('检索前确认'),'warn'):''}</div>`).join('')+
   (rows.some(r=>r.confirm)&&d.auto_work?'<small class="gold">工具审批优先于自动执行。</small>':'')
 }
 let issue=null;
 if(rows.length&&d.mode==='work'){
  if(missing.length)issue={target:'[name=deliverable]',message:missing.map(k=>tr(defaultFormats[k])).join(' / ')+' · '+tr('没有模型获准交付此类型，请更换参与者或调整工具权限。')};
  else if(research&&!researcher)issue={target:'[name=work_query]',message:'没有执行席位获准联网检索。'}
 }
 return {calls:ready.reduce((n,r)=>n+1+r.tasks.length,0),workers:ready,issue}
}
function accessPanel(t){
 const rows=t.state.confirm.required.map(([id,key])=>{
  const seat=t.spec.seats.find(s=>s.id===id);
  return `<span translate="no">${e(id+' · '+model(seat.model).name+' · '+tr(toolNames()[key]))}</span>`
 });
 return `<div class="access-panel"><b>请确认本次工具使用</b>${rows.join('')}
   ${t.spec.work_query?'<span translate="no">'+e(t.spec.work_query)+'</span>':''}
   ${btn('toolApprove','允许本次使用','shield-check','primary',t.id)}</div>`
}
