'use strict';

// Only unfinished input lives here. A model request still goes through sendChat
// or the normal, separately confirmed discussion / task form.
const homeInputs = new Map();
window.addEventListener('nexus-language',()=>{if(S?.models&&$('#top-status'))refreshTop()});
function homeInput(){
 if(!homeInputs.has(project))homeInputs.set(project,{text:'',id:''});
 return homeInputs.get(project)
}
const ownJobs=()=>S.jobs.filter(j=>j.project===project);
const working=j=>['queued','running'].includes(j.status);
const needsAction=j=>['paused','failed','waiting'].includes(j.status);
const homeExamples=[
 ['列出行动计划','请把以下目标拆成一周行动计划，列出每天要做的事和验收标准。\n\n'],
 ['比较两个方案','请从成本、时间和风险三个角度比较以下两个方案，说明取舍。\n\n'],
 ['整理会议记录','请从以下会议记录中提取结论、待办事项、负责人和截止时间。\n\n']
];
function startLink(action,iconName,label,note){
 return `<button class="start-link" data-a="${action}"><i class="start-symbol">${icon(iconName)}</i>
 <span><strong>${e(label)}</strong><small>${e(note)}</small></span>${icon('chevron-right')}</button>`
}
function welcome(){
 const models=orderedModels(availableModels()),entry=homeInput();
 if(!models.length){
  const none=disconnected();
  layout(`<div class="landing empty-start"><img src="/nexus.svg" width="50" alt="">
   <h1>${none?'未接入任何AI':'当前项目没有可用的模型'}</h1>
   <p>${none?'添加一个模型，就能在这里提问、讨论和分配任务。':'为这个项目授权模型，或切换到个人空间。'}</p>
   <div class="row">${none?btn('newModel','添加模型','plus','primary','chat')+btn('connections','接入选项','plug'):btn('page','管理项目','folder-kanban','primary','project')+btn('personal','个人空间','user-round')}</div>
   <div id="recent">${recentWork()}</div></div>`);
  return
 }
 const chosen=models.find(m=>m.id===entry.id)||models.find(m=>m.id!=='mock'&&m.category==='chat')||models.find(m=>m.id!=='mock')||models[0];
 if(entry.id!==chosen.id){entry.chosen=false;entry.multi=[]}
 entry.id=chosen.id;
 entry.multi=(entry.multi||[]).filter(id=>models.some(m=>m.id===id));
 const many=entry.multi.length>1;
 layout(`<div class="landing">
   <div class="landing-heading"><img src="/nexus.svg" alt="" width="38"><h1>今天想解决什么问题？</h1>
   ${hasDiscussionContent(discussionDraft())?btn('page','继续编辑讨论','square-pen','resume-draft','new'):''}</div>
   <div class="home-composer">
    <textarea id="prompt" rows="3" maxlength="24000" aria-label="输入问题" placeholder="直接提问，或写下议题后选择下方的讨论或任务…">${e(entry.text)}</textarea>
    <div class="home-tools">
     ${btn('homeAttach','','paperclip','bare','','引用资料')}
     ${btn('homeMulti','选择模型','users','bare')}${many?btn('homeSingle','切回单聊','message-circle','bare'):''}
     ${many?homeChips(entry):`<label class="model-pick"><select data-model-picker id="home-model" aria-label="选择模型">${groupedOptions(entry.id,true)}</select></label>
     ${btn('homePrefs','','sliders-horizontal','bare','','设置对话偏好和预算')}`}
     <span id="home-price" class="muted"></span>
     <div class="space"></div><kbd class="send-hint">Ctrl + Enter</kbd>${btn('homeSend',many?'新建讨论':'发送','arrow-up','primary','','Ctrl + Enter')}
    </div>
   </div>
   <div class="start-links">
    ${startLink('homeDebate','messages-square','新建讨论','一起讨论')}
    ${startLink('homeWork','list-checks','分配任务','先讨论，再分工')}
    ${startLink('homeDuel','scale','辩论','正反方自由换边')}
   </div>
   <div id="recent">${recentWork()}</div>
  </div>`);
 const prompt=$('#prompt'),picker=$('#home-model');
 prompt.oninput=()=>{entry.text=prompt.value;prompt.setCustomValidity('')};
 if(picker)picker.onchange=()=>{entry.multi=[];entry.id=picker.value;entry.chosen=true;entry.reselect=false;homePrice()};
 wireHome();if(!many)homePrice()
}
function homePrice(){
 const m=model(homeInput().id);
 const prefs=chatSettings.get(project+'/new/'+m.id)||m.chat_defaults;
 $('#home-price').textContent=m.id==='mock'?'模拟演练':m.id==='codex'?'消耗订阅额度':m.managed?'本地模型':'整段对话预算 '+money(prefs?.budget??1)
}
async function sendFromHome(){
 const entry=homeInput(),prompt=$('#prompt');
 if(!prompt.value.trim()){prompt.focus();prompt.setCustomValidity(tr('请输入问题后再发送。'));prompt.reportValidity();return}
 if(entry.reselect)return toast('草稿原来的模型已不可用，请重新选择模型。');
 if(entry.multi?.length>1)return startMeeting('chat');
 const m=selectedModel(entry.id),question=prompt.value.trim();
 activeChat=m.id;
 prompt.readOnly=true;
 try{
  await beginChat(m,question,()=>{if(entry.text===prompt.value){entry.text='';draftStore.flush()}})
 }finally{prompt.readOnly=false}
}
function startMeeting(mode){
 if(!availableModels().length)return go('new');
 const home=page==='home',entry=home?homeInput():{id:'',text:''};
 if(entry.reselect)return toast('草稿原来的模型已不可用，请重新选择模型。');
 const text=entry.text,ids=entry.multi?.length?entry.multi:entry.chosen?[entry.id]:[];
 ids.forEach(id=>selectedModel(id));
 const same=d=>d.mode===mode&&(!text.trim()||d.question===text)&&(!ids.length||d.seats.length===ids.length&&ids.every((id,i)=>d.seats[i].model===id));
 if(hasDiscussionContent(draft)&&same(draft)){activeTeam=null;return go('new')}
 const next=blankDiscussion();
 if(home&&text.trim())fromHome.set(next,{entry,text});
 next.question=text;next.mode=mode;
 next.seats=ids.map((model,i)=>({model,role:'',side:i%2?'con':'pro'}));
 if(mode==='work'&&home&&!preference('defaults',null))next.speeches=Math.max(2,ids.length);
 if(hasDiscussionContent(draft)){
  // Reuse a separate home draft. Do not send the old context to a different recipient.
  const key=JSON.stringify([project,'home',mode,ids]);
  const previous=groupDrafts.get(key);
  if(previous&&same(previous.draft))activeTeam=previous;
  else{
   if(previous&&hasDiscussionContent(previous.draft)&&!askUser('替换当前未提交的讨论草稿？'))return;
   activeTeam={key,mode,ids:next.seats.map(s=>s.model),draft:next};
   groupDrafts.set(key,activeTeam)
  }
 }else{activeTeam=null;draft=next}
 go('new');$('#question')?.focus()
}
function activityLabel(j){
 if(j.kind==='meeting')return ({chat:'Chat 会议',work:'Work 会议',duel:'辩论'})[j.mode]||'会议';
 return j.kind==='chat'&&j.model?model(j.model).name:kindName[j.kind]
}
function insertExample(i){
 const input=$('#prompt');
 const intro=tr(homeExamples[i][1].trim())+'\n\n';
 if(intro.length+input.value.length>input.maxLength)return input.focus();
 input.value=intro+input.value;
 input.dispatchEvent(new Event('input'));
 input.focus();input.setSelectionRange(input.value.length,input.value.length)
}
function recentWork(){
 const rows=ownJobs();
 if(!rows.length){
  if(!availableModels().length)return '';
  return `<div class="recent-head"><h2>试试这些问题</h2></div><div class="starter-examples">${homeExamples.map(([text],i)=>btn('exampleText',text,'corner-down-left','',i)).join('')}</div>`
 }
 const pending=rows.filter(needsAction),recent=rows.filter(j=>!needsAction(j));
 const focus=pending.length?`<section class="attention-list"><div class="recent-head"><h2>待处理</h2>
  ${btn('pendingActivity','待处理 '+pending.length,'arrow-right','pending-link')}</div>
  ${activityRows(pending.slice(0,3),true)}</section>`:'';
 if(!recent.length)return focus;
 return focus+`<div class="recent-head"><h2>最近使用</h2>
  ${btn('allActivity','查看全部','arrow-right','bare','jobs')}</div>${activityRows(recent.slice(0,5),true)}`
}
function activityRows(rows,compact=false){
 return `<div class="activity-list">${rows.map(j=>{
  const label=activityLabel(j);
  const glyph=({meeting:j.mode==='work'?'list-checks':j.mode==='duel'?'scale':'messages-square',chat:'message-square',debate:'messages-square',workflow:'workflow',agent:'list-checks',engineering:'terminal',search:'search'})[j.kind]||'file-text';
  const extra=j.status==='completed'?btn('rate','','star','bare',j.id,'评价')+(['debate','meeting'].includes(j.kind)?btn('duplicate','','copy','bare',j.id,'复制设置'):''):'';
  const stamp=j.created.slice(0,16).replace('T',' ');
  return `<div class="activity">
   <button class="activity-main" data-a="open" data-v="${e(j.id)}">
    ${j.kind==='chat'&&model(j.model).id?modelMark(model(j.model)):'<i>'+icon(glyph)+'</i>'}
    <span class="activity-text"><strong translate="no" title="${e(j.question||j.id)}">${e(j.question||j.id)}</strong>
    <small><span ${j.kind==='chat'?'translate="no"':''}>${e(label)}</span> · <span>${e(stamp)}</span></small></span>
    ${stateTag(j.status)}${compact?icon('chevron-right'):''}
   </button>
   ${compact?'':`<div class="row activity-tools">${extra}${btn('delete','','trash-2','bare',j.id,'删除历史')}</div>`}
  </div>`
 }).join('')}</div>`
}
// Search state follows a project and a section. No query text is persisted.
const activityViews=new Map();
function activityState(view=page){
 const key=project+'/'+view;
 if(!activityViews.has(key))activityViews.set(key,{query:'',filter:'all',kind:'all',top:0});
 return activityViews.get(key)
}
function activityKind(j){
 if(j.kind!=='meeting')return j.kind;
 return !j.mode||j.mode==='chat'?'chatMeeting':j.mode
}
function activityPanel(){
 const discussions=page==='list',state=activityState();
 const actions=discussions?btn('compareRuns','对照两次讨论','columns-2')+btn('page','新建讨论','plus','primary','new'):
  btn('search','联网检索','search')+btn('engineer','新建工程任务','terminal')+btn('homeWork','分配任务','list-checks','primary');
 const modes={all:'全部类型',chat:'单聊',chatMeeting:'Chat 会议',work:'Work 会议',duel:'辩论',debate:'讨论',workflow:'工作流',agent:'Agent 任务',engineering:'工程任务',rollback:'回滚',search:'检索',probe:'连接测试'};
 const kinds=discussions?{all:'全部类型',chatMeeting:'Chat 会议',work:'Work 会议',duel:'辩论',debate:'讨论'}:modes;
 layout(title(discussions?'讨论记录':'执行任务','',actions)+
  `<div class="find-jobs"><label>${icon('search')}<input type="search" id="find" value="${e(state.query)}" aria-label="按问题、编号或状态筛选" placeholder="按问题、编号或状态筛选"></label>
   <select id="job-kind" aria-label="任务类型">${opts(kinds,state.kind)}</select>
   <select id="job-filter" aria-label="任务状态">${opts({all:'全部状态',active:'进行中',pending:'待处理',done:'已完成',cancelled:'已取消'},state.filter)}</select>
  </div><div id="match-summary" aria-live="polite"></div><div id="matches"></div>`);
 const change=()=>{
  Object.assign(state,{query:$('#find').value,filter:$('#job-filter').value,kind:$('#job-kind').value,top:0});
  body.scrollTop=0;filterActivity()
 };
 $('#find').oninput=change;
 $('#job-filter').onchange=change;
 $('#job-kind').onchange=change;
 filterActivity();
 body.scrollTop=state.top;
 body.onscroll=()=>{if($('#job-filter')&&state===activityState())state.top=body.scrollTop}
}
function clearActivity(filter='all'){
 Object.assign(activityState('jobs'),{query:'',kind:'all',filter,top:0});
 go('jobs')
}
function filterActivity(){
 const state=activityState(),query=state.query.trim().toLowerCase(),filter=state.filter;
 const match=({active:working,pending:needsAction,done:j=>j.status==='completed',cancelled:j=>j.status==='cancelled'})[filter];
 const all=ownJobs().filter(j=>page!=='list'||['debate','meeting'].includes(j.kind));
 const compare=$('[data-a=compareRuns]');
 if(compare)compare.hidden=all.filter(j=>j.status==='completed').length<2;
 const rows=all.filter(j=>(!match||match(j))&&(state.kind==='all'||activityKind(j)===state.kind)&&
  [j.question,j.id,j.created?.slice(0,10),status[j.status],tr(status[j.status]),activityLabel(j),tr(activityLabel(j))].join(' ').toLowerCase().includes(query));
 if(page==='jobs'&&!match){
  const priority=j=>needsAction(j)?0:working(j)?1:2;
  rows.sort((a,b)=>priority(a)-priority(b))
 }
 const filtered=!!(query||match||state.kind!=='all');
 $('#match-summary').innerHTML=filtered?`<small>找到 ${rows.length} 条记录</small>${btn('clearActivity','清除筛选','x','bare')}`:'';
 $('#matches').innerHTML=rows.length?activityRows(rows):empty(filtered?'没有匹配的记录':page==='list'?'暂无讨论记录':'暂无任务记录');
 lucide.createIcons()
}
function repaintActivity(){
 if($('#recent')){$('#recent').innerHTML=recentWork();lucide.createIcons()}
 else if($('#job-filter'))filterActivity();
 else paint()
}

// Keep the current page mounted when a navigation group is toggled.
const expandedSections=new Set();
function navigation(section){
 const link=([id,t,i])=>btn('page',t,i,section===id?'on':'',id);
 const navLink=id=>link(navs.find(x=>x[0]===id));
 const group=(name,ico,ids)=>{
  if(ids.includes(section))expandedSections.add(name);
  return `<details data-group="${name}" ${expandedSections.has(name)?'open':''}>
    <summary title="${name}">${icon(ico)}<span>${name}</span>${icon('chevron-down')}</summary>
    ${ids.map(navLink).join('')}</details>`
 };
 $('nav').innerHTML=`<button class="quick-button" data-a="quick" title="快速查找">${icon('search')}<span>快速查找</span><kbd>Ctrl K</kbd></button>
   ${['home','use','collab','history','favorites'].map(navLink).join('')}
   <div class="nav-rule"></div>
   ${group('知识中心','library-big',['doc','memory','growth','decision'])}
   ${recentLinks()}
   <div class="space"></div><div class="nav-rule"></div>
   ${navLink('cost')}${navLink('settings')}${btn('guide','使用指南','circle-help')}`;
 for(const g of $$('nav details'))g.ontoggle=()=>{
  if(!g.isConnected)return;
  if(g.dataset.group==='recent')return remember('recent',g.open);
  if(g.open)expandedSections.add(g.dataset.group);else expandedSections.delete(g.dataset.group)
 };
 $('nav .on')?.setAttribute('aria-current','page');
}
const mobileNav=()=>matchMedia('(max-width:850px)').matches;
function dismissNav(){
 $('#frame').classList.remove('drawer');
 $('[data-a=sidebar]').setAttribute('aria-expanded',String(!mobileNav()&&!$('#frame').classList.contains('fold')))
}
function toggleNav(){
 if(mobileNav()){
  const shown=$('#frame').classList.toggle('drawer');
  $('[data-a=sidebar]').setAttribute('aria-expanded',String(shown))
 }else{
  $('#frame').classList.toggle('fold');dismissNav()
 }
}
function shellView(inCollab,onBoard,section){
 const main=$('main');
 const hasPanel=T?T.kind!=='meeting':['new','chat','flow','cost','memory','doc'].includes(page)&&!(page==='new'&&disconnected());
 main.dataset.view=page;
 main.classList.toggle('overview-closed',!T&&page==='new'&&!preference('overview',false));
 document.documentElement.classList.toggle('simple-ui',preference('simple',false));
 main.classList.toggle('using',onBoard);
 main.classList.toggle('full-width',!hasPanel);
 main.classList.toggle('with-tabs',inCollab);
 main.classList.remove('inspect');
 navigation(section);
 $('#tabs').innerHTML=inCollab?collabTabs()+'<div class="space"></div>'+btn('refresh','','refresh-cw','bare','','刷新'):'';
 $('#tabs .current')?.setAttribute('aria-current','page');
 $('#panel-toggle').hidden=!hasPanel;
}
function statusBar(ready,st){
 const running=ownJobs().filter(working).length;
 const canStop=S.jobs.some(j=>working(j)||j.status==='paused')||S.records.some(r=>r.kind==='schedule'&&r.enabled);
 const tasks=running?btn('runningActivity',running+' 运行中','activity','bare optional','jobs'):'';
 const counts=modelCounts();
 const signal=counts.failed?'fail':counts.active?'running':ready&&counts.verified===counts.total?'ok':'unknown';
 const caption=ready?tr('已配置 {0} · 已验证 {1}').replace('{0}',counts.total).replace('{1}',counts.verified):
    model('mock').ready&&allowedModel(model('mock'))?'模拟演练':disconnected()?'未接入任何AI':'当前项目没有可用的模型';
 $('#top-status').innerHTML=`<button class="bare secondary health" data-a="overview" title="运行概览"><i class="dot ${signal}"></i><span>${e(caption)}</span></button>
 ${tasks}<button class="bare thin" data-a="page" data-v="cost" title="成本中心"><span>剩余预算</span> ${remainingLabel(st)}</button>${noticeBell()}${btn('stop','全部停止','octagon-pause',S.jobs.some(working)?'danger':'bare stop-idle','','取消所有项目中的任务并停用全部定时计划')}`;
 $('#top-status [data-a=stop]').disabled=!canStop;
 lucide.createIcons()
}
function showOverview(){
 const st=S.stats;
 const pending=records('decision').filter(r=>!r.outcome);
 modal('运行概览',`<div class="stack summary-info">
  <div class="row between"><span>${navigator.onLine?'网络在线':'网络断开'}</span><time></time></div>
  <div class="row between"><span>${S.jobs.filter(working).length} 运行中</span><b>${st.tokens.toLocaleString()} Token</b></div>
  <div class="row between"><span>本项目讨论</span><b>${ownJobs().filter(j=>['debate','meeting'].includes(j.kind)).length}</b></div>
  <div class="row between"><span>本月调用</span><b>${st.count}</b></div>
  ${pending.length?box('待回访决策',pending.map(r=>`<p translate="no">${e(r.title)} · ${e(r.date)}</p>`).join('')+btn('jump','决策档案','notebook-tabs','','decision')):''}
  <div class="status-list">${availableModels().map(m=>`<div class="row">${modelMark(m)}<span class="space" translate="no">${e(m.name)}</span>${modelHealth(m)}</div>`).join('')}</div>
  ${budget()}<div class="row">${btn('jump','模型使用','panels-top-left','','use')}${btn('jump','执行任务','list-checks','','jobs')}${btn('jump','成本中心','wallet','','cost')}</div></div>`);
 clock()
}
function helpGuide(){
 modal('使用指南',`<div class="guide-steps">
  ${startLink('guideAdd','plug','添加模型','选择供应商和模型，填入密钥并保存。')}
  ${startLink('guideHome','message-square','工作台首页','选择一个模型，输入问题，按 Ctrl + Enter 发送。')}
  ${startLink('guideTeam','panels-top-left','模型使用','拖入 Chat 或 Work，也可以为辩论选择正反方。选好后点「进入」。')}
  ${startLink('guideJobs','network','协作中心','新建讨论、查看讨论记录，或切换项目和任务。')}
  </div><small>Ctrl + K　<span>快速查找</span></small>`)
}
function quickFind(){
 const pool=[
  ...navs.map(([v,t,i])=>['jump',v,t,i]),
  ...collabPages.map(([v,t,i])=>['jump',v,t,i]),
  ['overview','','运行概览','activity'],['guideAdd','','添加模型','plug'],['quickProject','','新建项目','folder-plus'],
  ['guide','','使用指南','circle-help'],['quickRefresh','','刷新','refresh-cw'],
  ...availableModels().map(m=>['directChat',m.id,modelTitle(m),'message-circle','Chat']),
  ...ownJobs().map(j=>['open',j.id,j.question||j.id,'history',kindName[j.kind]])
 ];
 modal('快速查找','<input id="quick-search" type="search" autocomplete="off" placeholder="搜索功能、模型或当前项目的记录" aria-label="快速查找"><div id="quick-results"></div>');
 const input=$('#quick-search'),result=$('#quick-results');
 function draw(){
  const q=input.value.trim().toLowerCase();
  result.innerHTML=pool.filter(([,v,t,,kind])=>
   [t,kind?t:tr(t),kind?tr(kind):'',v].join(' ').toLowerCase().includes(q)).slice(0,60)
   .map(([a,v,t,i,kind])=>`<button type="button" class="bare" data-a="${a}" data-v="${e(v)}">${icon(i)}<span ${kind?'translate="no"':''}>${e(t)}</span>${kind?'<small>'+e(kind)+'</small>':''}</button>`).join('')||empty('没有匹配的记录');
  result.scrollTop=0;lucide.createIcons()
 }
 input.oninput=draw;draw();input.focus();
 dlg.querySelector('form').onkeydown=ev=>{
  const rows=[...result.querySelectorAll('button')],idx=rows.indexOf(ev.target);
  if(!rows.length||ev.isComposing)return;
  if(ev.key==='Enter'&&ev.target===input){ev.preventDefault();rows[0].click()}
  if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){
   ev.preventDefault();
   const next=ev.key==='ArrowDown'?Math.min(idx+1,rows.length-1):idx<0?rows.length-1:idx-1;
   (rows[next]||input).focus()
  }
 }
}
function jump(v){closeDialog();go(v)}
const workspaceActions={
 overview:showOverview,guide:helpGuide,guideAdd:()=>configure('new','chat'),
 guideHome:()=>jump('home'),guideTeam:()=>jump('use'),guideJobs:()=>jump('new'),
 quick:quickFind,jump,personal:()=>switchProject('local','home'),
 quickProject:()=>recordEditor('project'),quickRefresh:()=>{closeDialog();return act('refresh')},
 directChat:id=>{closeDialog();assistantActions.openChat(id)},
 allActivity:()=>clearActivity(),pendingActivity:()=>clearActivity('pending'),runningActivity:()=>clearActivity('active'),
 clearActivity:()=>{Object.assign(activityState(),{query:'',kind:'all',filter:'all',top:0});paint();$('#find')?.focus()},
 homeSend:sendFromHome,homeModels:()=>go('use'),homeDebate:()=>startMeeting('chat'),homeWork:()=>startMeeting('work'),
 exampleText:insertExample,homePrefs:()=>{activeChat=homeInput().id;assistantActions.chatSettings()}
};
document.addEventListener('keydown',ev=>{
 if(ev.key==='Escape')dismissNav();
 if(ev.ctrlKey&&ev.key.toLowerCase()==='k'&&!ev.isComposing&&S?.models&&!dlg.open){
  ev.preventDefault();dismissNav();quickFind()
 }
});
document.addEventListener('click',ev=>{
 if(ev.target.closest('[data-a=sidebar]'))return;
 if(!ev.target.closest('nav')||ev.target.closest('nav button'))dismissNav()
});
matchMedia('(max-width:850px)').addEventListener('change',dismissNav);
