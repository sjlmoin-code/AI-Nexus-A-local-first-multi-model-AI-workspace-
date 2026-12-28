'use strict';
let pickedModel='',modelSearch='';
const pickHint='拖入模型或点「＋」选择成员，选好后点「进入」。';

function modelTile(m){
 const apiName=m.model||m.version||m.provider;
 const star=modelShelfState().stars.includes(m.id);
 const settings=btn('configure','','settings','bare tile-settings',m.id,'设置 · '+m.name);
 return `<article data-profile="${e(m.id)}" class="model-tile use-card" draggable="true">
 <button class="pick-model" type="button" data-a="pickModel" data-v="${e(m.id)}" aria-pressed="${m.id===pickedModel}" aria-label="选择 ${e(m.name)} · ${e(apiName)}">
 ${modelMark(m)}<strong title="${e(m.name)}">${e(m.name)}</strong>
 <span class="model-code" title="${e(apiName)}">${e(apiName)}</span>
 </button><button class="bare tile-star" type="button" data-a="modelStar" data-v="${e(m.id)}" aria-pressed="${star}" title="收藏">${icon('star')}</button>
 <div class="tile-bottom">${badge(classNames[m.category],m.category==='agent'?'agent-label':'green')}${modelHealth(m)}${btn('modelMenu','','ellipsis','bare',m.id,'模型操作')}${settings}</div>
 </article>`
}
// Common search aliases supplement the API provider label without changing it.
const providerAliases={
 deepseek:'深度求索',gemini:'谷歌',qwen:'阿里巴巴 通义千问 通義千問 Alibaba',
 zhipu:'智譜 Z.ai',kimi:'Moonshot',stepfun:'階躍星辰',openai:'ChatGPT'
};
function matchingModels(rows){
 const normalize=value=>value.normalize('NFKC').toLowerCase().trim();
 const terms=normalize(modelSearch).split(/\s+/);
 return rows.filter(m=>{
   if(shelf!=='all'&&shelf!==m.category)return false;
   if(!terms[0])return true;
   const provider=providerNames[m.type]||m.provider||'';
   const fields=normalize([m.name,m.model,m.version,m.type,m.provider,provider,tr(provider),providerAliases[m.type]].join(' '));
   return terms.every(term=>fields.includes(term))
 })
}
function modelShelf(){
 const tabs=Object.entries({all:'全部',...classNames}).map(([k,t])=>btn('shelf',t,'',k===shelf?'on':'',k)).join('');
 return `<div class="shelf-bar"><h2>可用模型</h2><small role="status" id="model-count"></small>
 <div class="shelf-search">${icon('search')}
 <input type="search" autocomplete="off" id="model-search" value="${e(modelSearch)}" aria-label="搜索模型" aria-controls="model-results" placeholder="搜索名称、模型 ID 或供应商">
 <button type="button" class="bare" data-a="clearModelSearch" title="清除搜索" aria-label="清除搜索">${icon('x')}</button></div>
 <div class="seg" role="group" aria-label="模型分类">${tabs}</div></div>
 <div class="tile-list" id="model-results"></div><div class="no-ai shelf-empty" hidden></div>`
}
function refreshModelList(){
 const rows=orderedModels(matchingModels(availableModels())),list=$('#model-results'),empty=$('.shelf-empty');
 if(pickedModel&&!rows.some(m=>m.id===pickedModel))pickModel('');
 $('.shelf-search button').hidden=!modelSearch;
 $('#model-count').textContent=rows.length+' 个模型';
 list.hidden=!rows.length;
 list.innerHTML=rows.map(modelTile).join('');
 list.scrollTop=list.scrollLeft=0;
 lucide.createIcons({root:list});
 empty.hidden=!!rows.length;
 if(!rows.length){
  const message=modelSearch.trim()?'没有匹配的模型':shelf==='all'?'暂无可用模型':'暂无 '+classNames[shelf]+' 分类的可用模型';
  empty.innerHTML=`<p>${message}</p>${btn('clearModelSearch','显示全部','','','all')}`
 }
}
function filterModelShelf(value){
 shelf=value;
 pickModel('');
 for(const button of $$('.shelf-bar [data-a=shelf]')){
  button.setAttribute('aria-pressed',String(button.dataset.v===shelf));
  button.classList.toggle('on',button.dataset.v===shelf)
 }
 const add=$('.head [data-a=newModel]');
 if(add)add.dataset.v=shelf==='agent'?'agent':'chat';
 refreshModelList()
}
function clearModelSearch(value){
 const input=$('#model-search');
 input.value=modelSearch='';
 if(value==='all')filterModelShelf('all');else refreshModelList();
 input.focus({preventScroll:true})
}
// The two debate sides share the seat limit, independently of Chat and Work.
const dropLabels={chat:'Chat',work:'Work',pro:'正方',con:'反方'};
const sideAction={pro:'加入正方',con:'加入反方'};
const opponent={pro:'con',con:'pro'};
const selections=new Map(),previousSelections=new Map();
let selectionProject='';
function groups(){
 if(!selections.has(project))selections.set(project,{chat:[],work:[],pro:[],con:[]});
 return selections.get(project)
}
function debateMembers(){
 const {pro,con}=groups();
 return [...pro,...con]
}
function selectionFeedback(message=pickedModel?'已选中模型，点目标区域的「＋」加入。':pickHint){
 const hint=$('main.using .head .caption');
 if(hint)hint.textContent=message;
 const undo=$('main.using [data-a=undoBoard]');
 if(undo)undo.disabled=!previousSelections.has(project)
}
function rememberBoard(reset=false){
 previousSelections.set(project,{list:structuredClone(groups()),filters:reset?{shelf,modelSearch}:null})
}
function undoBoard(){
 const previous=previousSelections.get(project);
 if(!previous)return;
 previousSelections.delete(project);
 const ready=new Set(availableModels().map(m=>m.id));
 const partial=Object.values(previous.list).some(ids=>ids.some(id=>!ready.has(id)));
 selections.set(project,previous.list);
 if(previous.filters)({shelf,modelSearch}=previous.filters);
 pickedModel='';
 paint();
 selectionFeedback(partial?'部分模型已不可用，仅恢复可用成员。':'已撤销上次选人操作。')
}
function clearTeam(mode){
 const list=groups(),keys=mode==='duel'?['pro','con']:[mode];
 if(!keys.some(key=>list[key]?.length))return;
 rememberBoard();
 for(const key of keys)list[key]=[];
 redrawGroup(keys[0]);
 selectionFeedback('已清空该组，可撤销。')
}
function clearTeamButton(mode,show){
 if(!show)return '';
 const label={chat:'清空 Chat 名单',work:'清空 Work 名单',duel:'清空辩论双方'}[mode];
 return `<button type="button" class="bare clear-team" data-a="clearTeam" data-v="${mode}" title="${label}" aria-label="${label}">${icon('list-x')}</button>`
}
function memberCard(m,mode,lead){
 const code=m.model||m.version||m.provider;
 const side=opponent[mode];
 const role=side?btn('moveSide','',mode==='pro'?'arrow-right':'arrow-left','bare move-side',m.id,mode==='pro'?'移到反方':'移到正方'):
   groups()[mode].length<2?'':lead?`<span class="lead-tag" title="先发言">${icon('flag')}<span>先发言</span></span>`:btn('makeLead','移到首位','arrow-up-to-line','bare lead-button',m.id);
 return `<article class="member-card" data-profile="${e(m.id)}" ${side?'draggable="true"':''}>
 <div class="member-heading">${modelMark(m)}<strong title="${e(modelTitle(m))}">${e(m.name)}</strong>
 ${badge(classNames[m.category],m.category==='agent'?'agent-label':'green')}${btn('removeMember','','x','bare remove-member',m.id,'移除 '+m.name)}</div>
 <div class="member-tags"><span class="model-code" title="${e(code)}">${e(code)}</span>${role}</div></article>`
}
function pendingMember(mode){
 const list=groups(),ids=list[mode],team=opponent[mode]?debateMembers():ids;
 if(ids.includes(pickedModel))return '';
 if(!team.includes(pickedModel)&&team.length&&(pickedModel==='mock'||team.includes('mock')))return '';
 return pickedModel
}
function addChoice(mode){
 const label=dropLabels[mode],selected=pendingMember(mode);
 const text=selected?'加入「'+model(pickedModel).name+'」':'选择模型';
 const tip=sideAction[mode]||(selected?'将「'+model(selected).name+'」加入 '+label:'添加到 '+label);
 return `<button type="button" class="add-member${selected?' add-picked':''}" data-a="chooseMode" data-v="${mode}" title="${e(tip)}" aria-label="${e(tip)}">
 <span class="add-icon">${icon('plus')}</span><span class="choice-label">${e(text)}</span></button>`
}
function enterButton(mode,ready){
 return `<button type="button" data-a="enterMode" data-v="${mode}" class="enter-mode" title="${mode==='duel'&&!ready?'请选择至少一名正方和一名反方':'新建讨论'}" ${ready?'':'disabled'}>进入${icon('arrow-right')}</button>`
}
function duelTarget(){
 const list=groups(),count=list.pro.length+list.con.length;
 const ready=list.pro.length&&list.con.length;
 function column(side){
  const ids=list[side],label=dropLabels[side];
  return `<section class="duel-side" data-drop="${side}" aria-label="${label}">
   <div class="side-title"><strong>${label}</strong><small>${ids.length}</small>
    ${ids.length&&count<8?addChoice(side):''}</div>
   <div class="member-grid ${ids.length?'':'unfilled'}">
    ${ids.length?ids.map(id=>memberCard(model(id),side)).join(''):addChoice(side)}
   </div>
   <div class="drop-prompt">${icon('plus')}<span>${sideAction[side]}</span></div>
  </section>`
 }
 return `<section class="mode-target duel-target" data-mode="duel" aria-label="辩论">
  <div class="mode-heading"><span class="mode-icon">${icon('scale')}</span>
   <strong>辩论</strong><small aria-live="polite">${count} / 8</small>${clearTeamButton('duel',count)}
   <span class="mode-desc">${ready?'正反方自由换边':'双方各选至少一个模型'}</span>
   <div class="space"></div>
   <button type="button" data-a="duelFlow" class="duel-flow" title="${ready?'辩论工作流':'请选择至少一名正方和一名反方'}" ${ready?'':'disabled'}>${icon('workflow')}<span>用于工作流</span></button>
   ${enterButton('duel',ready)}
  </div>
  <div class="duel-columns">${column('pro')}${column('con')}</div>
 </section>`
}
function modeTarget(mode){
 const chat=mode==='chat',label=chat?'Chat':'Work',ids=groups()[mode];
 const desc=chat?'一起讨论':'先讨论，再分工';
 const direct=chat&&ids.length===1?btn('openChat','单聊','message-circle','direct-chat',ids[0]):'';
 const add=ids.length<8&&!ids.includes('mock')?addChoice(mode):'';
 return `<section data-drop="${mode}" class="mode-target" aria-label="${label} 成员">
 <div class="mode-heading"><span class="mode-icon">${icon(chat?'messages-square':'list-checks')}</span>
 <strong>${label}</strong><small aria-live="polite">${ids.length} / 8</small>${clearTeamButton(mode,ids.length)}
 <span class="mode-desc">${desc}</span><div class="space"></div>${direct}
 ${enterButton(mode,ids.length)}</div>
 <div class="member-grid ${ids.length?'':'unfilled'}">${ids.map((id,i)=>memberCard(model(id),mode,i===0)).join('')}${add}</div>
 <div class="drop-prompt">${icon('plus')}松开以加入 ${label}</div></section>`
}
function modelBoard(){
 if(selectionProject!==project){selectionProject=project;pickedModel='';modelSearch='';shelf='all'}
 const rows=availableModels(),ready=new Set(rows.map(m=>m.id));
 if(!ready.has(pickedModel))pickedModel='';
 const list=groups();
 for(const mode of Object.keys(dropLabels))list[mode]=list[mode].filter(id=>ready.has(id));
 const controls=btn('undoBoard','撤销','undo-2','bare undo-board','','撤销上次选人操作')+btn('resetBoard','重置','rotate-ccw','bare','','重置选人');
 const actions=(rows.length?controls:'')+btn('useHistory','使用记录','history')+btn('connections','接入选项','plug');
 const first=disconnected();
 const head=title('模型使用',rows.length?pickHint:'',actions+(first?'':btn('newModel','添加模型','plus','primary',shelf==='agent'?'agent':'chat')));
 if(first){
   layout(head+disconnectedPanel());
   $('.no-ai h2').insertAdjacentHTML('afterend','<p>添加 API 模型，或在「接入选项」启动本地千问、恢复已有模型。</p>');
   return
 }
 if(!rows.length){
   layout(head+`<section class="no-ai"><div class="plug-icon">${icon('lock-keyhole')}</div>
   <h2>当前项目没有可用模型</h2>${btn('page','设置项目授权','lock-keyhole','primary','project')}</section>`);
   return
 }
 const cards=modelShelf();
 layout(head+`<div class="use-board"><section class="use-shelf" aria-label="可用模型">${cards}</section>
 <div class="mode-list" aria-label="使用模式">${modeTarget('chat')}${modeTarget('work')}${duelTarget()}</div></div>`);
 $('.head .caption').setAttribute('role','status');
 selectionFeedback();
 for(const b of $$('.shelf-bar [data-a=shelf]'))b.setAttribute('aria-pressed',String(b.dataset.v===shelf));
 const search=$('#model-search');
 search.oninput=()=>{modelSearch=search.value;refreshModelList()};
 search.onkeydown=ev=>{
  if(ev.key==='Escape'&&!ev.isComposing&&search.value){ev.preventDefault();ev.stopPropagation();clearModelSearch()}
 };
 refreshModelList();
 bindModelDrag($('.use-board'))
}
function resetBoard(){
 if(!askUser('清空当前项目的 Chat、Work 和辩论名单？模型配置、草稿和历史记录都会保留。'))return;
 const hasMembers=Object.values(groups()).some(ids=>ids.length);
 if(hasMembers||modelSearch||shelf!=='all')rememberBoard(true);
 selections.delete(project);pickedModel='';modelSearch='';shelf='all';paint();
 if(hasMembers)selectionFeedback('已重置选人，可撤销。')
}
function pickModel(id){
 if(id)selectedModel(id);
 pickedModel=id;
 selectionFeedback();
 for(const button of $$('.pick-model'))button.setAttribute('aria-pressed',String(button.dataset.v===id));
 for(const button of $$('.use-board .add-member')){
   const zone=button.parentElement;
   button.outerHTML=addChoice(button.dataset.v);
   lucide.createIcons({root:zone})
 }
}
function redrawGroup(mode,showId){
 const duel=!!opponent[mode],selector=duel?'.duel-target':'[data-drop="'+mode+'"]';
 const scroll=[...$(selector).querySelectorAll('.member-grid')].map(grid=>grid.scrollTop);
 $(selector).outerHTML=duel?duelTarget():modeTarget(mode);
 const panel=$(selector),grid=$('[data-drop="'+mode+'"] .member-grid');
 lucide.createIcons({root:panel});
 panel.querySelectorAll('.member-grid').forEach((el,i)=>el.scrollTop=scroll[i]);
 const card=Array.from(grid.querySelectorAll('.member-card')).find(el=>el.dataset.profile===showId);
 if(card)card.scrollIntoView({block:'nearest',inline:'nearest'})
}
function chooseMode(mode,id){
 const ids=groups()[mode],other=opponent[mode],team=other?debateMembers():ids;
 if(id&&ids.includes(id))return toast('这个模型已经在该组中。');
 if(!id)id=pendingMember(mode);
 if(!id){
   const candidates=availableModels().filter(m=>!team.includes(m.id)&&(!team.length||m.id!=='mock'&&!team.includes('mock')));
   if(!candidates.length)return toast('暂无其他可用模型。');
   return modal(sideAction[mode]||'添加到 '+dropLabels[mode],candidates.map(m=>{
     const code=m.model||m.version||m.provider;
     return `<button type="button" class="pick-member" data-a="addMember" data-mode="${mode}" data-v="${e(m.id)}">
      ${badge(classNames[m.category])}${modelMark(m)}<span class="member-label" title="${e(modelTitle(m))}">${e(m.name)}</span>
      <small class="model-code" title="${e(code)}">${e(code)}</small>${icon('plus')}</button>`
   }).join(''))
 }
 selectedModel(id);
 const moving=other&&groups()[other].includes(id);
 if(team.length>=8&&!moving)throw Error('每组最多可选择 8 个模型。');
 if(!moving&&team.length&&(id==='mock'||team.includes('mock')))throw Error('离线模拟请单独使用。');
 rememberBoard();
 if(moving)groups()[other]=groups()[other].filter(mid=>mid!==id);
 ids.push(id);
 if(pickedModel)pickModel('');
 redrawGroup(mode,id);
 selectionFeedback(moving?'已换边，可撤销。':pickHint)
}
function addMember(id,el){
 const mode=el.dataset.mode;
 closeDialog();chooseMode(mode,id)
}
function removeMember(id,el){
 const mode=el.closest('[data-drop]').dataset.drop;
 rememberBoard();
 groups()[mode]=groups()[mode].filter(x=>x!==id);
 redrawGroup(mode);
 selectionFeedback('已移除成员，可撤销。')
}
function moveSide(id,el){
 const side=el.closest('[data-drop]').dataset.drop;
 chooseMode(opponent[side],id)
}
function makeLead(id,el){
 const mode=el.closest('[data-drop]').dataset.drop,list=groups();
 if(!list[mode].includes(id))return;
 rememberBoard();
 list[mode]=[id,...list[mode].filter(x=>x!==id)];
 redrawGroup(mode,id);
 selectionFeedback('已调整发言顺序，可撤销。')
}

// All entry points use the same composer. Keep drafts separate by project,
// mode and selected team so private context never follows a new selection.
const groupDrafts=new Map();
let activeTeam=null;
function discussionDraft(){return activeTeam?.draft||draft}
function hasDiscussionContent(d){
 return d.seats.length||d.question||d.work_query||d.facts||d.position||d.reasons||d.goal||d.resources||d.hypotheses||d.time_limit||d.memory_ids.length
}
function teamDefaults({mode,ids,proCount}){
 const d=blankDiscussion();
 d.mode=mode;if(ids.length&&!preference('defaults',null))d.speeches=ids.length*2;
 d.seats=ids.map((model,i)=>({model,role:'',side:(mode==='duel'?i<proCount:i%2===0)?'pro':'con'}));
 return d
}
function enterMode(mode){
 const duel=mode==='duel',list=groups();
 if(duel&&(!list.pro.length||!list.con.length))return toast('请选择至少一名正方和一名反方');
 const ids=duel?debateMembers():[...list[mode]],proCount=duel?list.pro.length:0;
 if(!ids.length||ids.length>8)return;
 ids.forEach(selectedModel);
 // The same ordered models can form different sides. Keep their drafts separate.
 const key=JSON.stringify([project,mode,ids,proCount]);
 const team={key,mode,ids,proCount},defaults=teamDefaults(team);
 if(!groupDrafts.has(key))groupDrafts.set(key,{...team,draft:defaults});
 activeTeam=groupDrafts.get(key);
 const d=activeTeam.draft;
 if(d.mode!==mode){d.mode=mode;d.auto_work=false}
 if(d.seats.length!==ids.length||d.seats.some((s,i)=>s.model!==ids[i])){
   d.seats=defaults.seats.map(s=>d.seats.find(prev=>prev.model===s.model)||s);
   d.auto_work=false
 }
 if(duel)d.seats.forEach((seat,i)=>seat.side=defaults.seats[i].side);
 go('new');$('#question')?.focus()
}
document.addEventListener('keydown',ev=>{
 if(page!=='use'||current||dlg.open||ev.defaultPrevented||ev.isComposing||!previousSelections.has(project)||
    ev.target.isContentEditable||ev.target.closest?.('input,textarea,select,[role=textbox]'))return;
 if((ev.ctrlKey||ev.metaKey)&&!ev.shiftKey&&!ev.altKey&&ev.key.toLowerCase()==='z'){
  ev.preventDefault();
  undoBoard()
 }
});
function bindModelDrag(board){
 let source=null,target=null;
 board.addEventListener('keydown',ev=>{
   if(ev.key==='Escape'&&pickedModel)pickModel('')
 });
 const tiles=board.querySelector('.tile-list');
 tiles?.addEventListener('wheel',ev=>{
   if(ev.ctrlKey||ev.shiftKey||ev.deltaX||tiles.scrollHeight>tiles.clientHeight)return;
   const left=tiles.scrollLeft;
   tiles.scrollLeft+=ev.deltaY*(ev.deltaMode===1?18:1);
   if(left!==tiles.scrollLeft)ev.preventDefault()
 },{passive:false});
 function highlight(zone){
   if(zone===target)return;
   target?.classList.remove('over');target=zone;target?.classList.add('over')
 }
 function clearDrag(){
   highlight(null);source?.classList.remove('dragging');source=null;
   board.classList.remove('is-dragging')
 }
 board.addEventListener('dragstart',ev=>{
   const tile=ev.target.closest('.use-card,.duel-side .member-card');
   if(!tile||tile.querySelector('.tile-bottom button:hover,.member-card button:hover')){ev.preventDefault();return}
   source=tile;
   ev.dataTransfer.effectAllowed=tile.closest('.duel-side')?'copyMove':'copy';
   ev.dataTransfer.setData('application/x-nexus-model',tile.dataset.profile);
   board.classList.add('is-dragging');tile.classList.add('dragging')
 });
 board.addEventListener('dragover',ev=>{
   if(!source)return;
   const zone=ev.target.closest('[data-drop]')||(source?.matches('.use-card')?ev.target.closest('.use-card'):null);highlight(zone);
   if(zone){ev.preventDefault();ev.dataTransfer.dropEffect=source.closest('.duel-side')&&opponent[zone.dataset.drop]?'move':'copy'}
 });
 board.addEventListener('dragleave',ev=>{
   if(target&&!target.contains(ev.relatedTarget))highlight(null)
 });
 board.addEventListener('dragend',clearDrag);
 board.addEventListener('drop',ev=>{
   ev.preventDefault();
   const zone=ev.target.closest('[data-drop]')||(source?.matches('.use-card')?ev.target.closest('.use-card'):null),id=source?.dataset.profile;
   clearDrag();
   if(!id||!zone)return;
   if(zone.matches('.use-card'))return sortTile(id,zone.dataset.profile);
   try{chooseMode(zone.dataset.drop,id)}catch(err){toast(err.message)}
 })
}
function useHistory(){
 const rows=S.jobs.filter(j=>j.project===project);
 modal('使用记录',`<h3>Chat · 历史对话</h3>${chatRows()}<h3>多人讨论</h3>${jobs(rows.filter(j=>j.kind==='debate'||j.kind==='meeting'&&j.mode!=='work'),true)}<h3>Work · 任务记录</h3>${jobs(rows.filter(j=>j.kind==='agent'||j.kind==='meeting'&&j.mode==='work'))}`)
}

