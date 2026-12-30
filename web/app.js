'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s)), body=$('#body'),right=$('aside'),foot=$('footer'),dlg=$('dialog');
const e=x=>String(x??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const icon=n=>n?`<i data-lucide="${n}"></i>`:'',btn=(a,label='',ico='',cls='',v='',tip='')=>`<button type="button" data-a="${a}" data-v="${e(v)}" class="${cls}" title="${e(tip||label)}">${icon(ico)}${label?`<span>${e(label)}</span>`:''}</button>`;
const opts=(options,val)=>Object.entries(options).map(([k,v])=>{
 const name=S?.models?.find(m=>m.id===k)?.name;
 const label=name&&(v===name||String(v).startsWith(name+' · '))?' data-model-name="'+e(name)+'"':'';
 return `<option${label} value="${e(k)}"${k===String(val)?' selected':''}>${e(v)}</option>`
}).join('');
const field=(name,label,val='',type='text',extra='')=>`<label class="label">${e(label)}${type==='area'?`<textarea rows="3" name="${name}" ${extra}>${e(val)}</textarea>`:typeof type==='object'?`<select name="${name}" ${extra}>${opts(type,val)}</select>`:`<input type="${type}" name="${name}" value="${e(val)}" ${extra}>`}</label>`;
const check=(name,label,v=false)=>`<label class="check" ${name.startsWith('allow_')?'translate="no"':''}><input type="checkbox" name="${name}" ${v?'checked':''}>${e(label)}</label>`;
const badge=(t,cls='')=>`<span class="badge ${cls}">${e(t)}</span>`,title=(t,desc='',actions='')=>`<div class="row head"><div><h1>${e(t)}</h1>${desc?`<p class="caption" ${page==='home'&&project!=='local'?'translate="no"':''}>${e(desc)}</p>`:''}</div><div class="space"></div>${actions}</div>`;
const box=(t,html,ico)=>`<section><h3 class="row">${icon(ico)}${e(t)}</h3>${html}</section>`,empty=(s='暂无记录',i='inbox')=>`<div class="empty">${icon(i)}${e(s)}</div>`,meter=(n,max=100)=>`<div class="meter"><div style="width:${Math.max(0,Math.min(100,100*n/(max||1)))}%"></div></div>`;
const link=(url,label)=>/^https?:\/\//i.test(url)?`<a href="${e(url)}" target="_blank" rel="noreferrer noopener">${e(label)}</a>`:e(label);
function markdown(text){
 return DOMPurify.sanitize(marked.parse(String(text||''),{breaks:true}),{FORBID_TAGS:['img','style','svg','input','form','button','iframe','audio','video','math','object','embed','textarea','select','meta','link'],FORBID_ATTR:['style','class','id','name'],ALLOW_DATA_ATTR:false,ALLOWED_URI_REGEXP:/^https?:\/\//i})
}
function polish(){
 for(const picker of $$('select[data-model-picker]')){
  picker.removeAttribute('data-model-picker');
  decorateModelPicker(picker)
 }
 lucide.createIcons();
 $$('.markdown:not(.ready)').forEach(el=>{
   el.classList.add('ready');el.querySelectorAll('a').forEach(a=>{a.target='_blank';a.rel='noreferrer noopener'})
   el.querySelectorAll('pre code').forEach(n=>hljs.highlightElement(n));
   renderMathInElement(el,{throwOnError:false,trust:false,maxExpand:300,delimiters:[{left:'$$',right:'$$',display:true},{left:'\\(',right:'\\)',display:false},{left:'$',right:'$',display:false}]})
 })
}
let tid;
function toast(msg){clearTimeout(tid);let t=$('#toast');(dlg.open?dlg:document.body).append(t);t.textContent=msg;tid=setTimeout(()=>t.textContent='',5000)}
async function api(op,b={},keepalive=false){
 if(op==='create'||(op==='save'&&b.kind==='schedule'&&b.spec))b={...b,spec:{...b.spec,...NexusLocale.outputSettings()}};
 if(op==='privacy-chat')b={...b,...NexusLocale.outputSettings()};
 const r=await privacyFetch('/api/'+op,{keepalive,method:'POST',headers:{'Content-Type':'application/json','X-Nexus':$('meta[name=nexus-token]').content},body:JSON.stringify(b)});
 const j=await r.json();if(j.review)privacyQueue();if(!r.ok)throw Error(j.error||'服务拒绝请求'); return j.value
}
// API portals, pricing references and rendered replies share the same click
// path. Chrome's native _blank would stay in the desktop app's isolated profile.
function openWebLink(ev){
 if(ev.defaultPrevented||ev.button!==(ev.type==='auxclick'?1:0))return;
 const anchor=ev.target.closest?.('a[href]');
 if(!anchor||anchor.hasAttribute('download'))return;
 let url;
 try{url=new URL(anchor.href,location.href)}catch{ev.preventDefault();toast('无效的网页链接。');return}
 if(!['https:','http:'].includes(url.protocol)||url.origin===location.origin)return;
 ev.preventDefault();
 if(!ev.isTrusted||ev.detail>1)return;
 api('open-link',{url:url.href}).catch(err=>toast(err.message))
}
document.addEventListener('click',openWebLink);
document.addEventListener('auxclick',openWebLink);

function download(name,data){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type:'text/plain;charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function modal(t,html,submit,save='保存',wide=false){
 closeDialog();dlg.className=wide?'wide':'';
 dlg.innerHTML=`<form autocomplete="off"><div class="row"><h2>${e(t)}</h2><div class="space"></div>${btn('close','','x','bare','','关闭')}</div>${html}${submit?`<div class="row"><div class="space"></div>${btn('close','取消','','bare')}<button class="primary">${e(save)}</button></div>`:''}</form>`;
 dlg.showModal();polish();
 dlg.querySelector('form').onsubmit=async ev=>{
   ev.preventDefault();if(!submit)return;
   const f=ev.target,a=Object.fromEntries(new FormData(f));
   for(const el of f.querySelectorAll('[type=checkbox]'))a[el.name]=el.checked;
   ev.submitter?.setAttribute('disabled','');
   try{if(await submit(a)!==false)closeDialog()}catch(err){toast(err.message)}finally{ev.submitter?.removeAttribute('disabled');draftStore.queue()}
 }
}
function closeDialog(){if($('#toast'))document.body.append($('#toast'));dlg.close();dlg.replaceChildren()}
dlg.addEventListener('cancel',ev=>{ev.preventDefault();closeDialog()})
const navs=[
 ['home','首页','layout-dashboard'],['use','模型使用','panels-top-left'],
 ['collab','协作中心','network'],['history','历史记录','history'],['favorites','收藏夹','star'],
 ['doc','个人知识库','library-big','知识与成长'],['memory','长期记忆','brain'],['growth','成长分析','chart-no-axes-combined'],['decision','决策档案','notebook-tabs'],
 ['schedule','定时任务','calendar-clock','系统管理'],['cost','成本中心','wallet'],['log','系统日志','scroll-text'],['settings','设置','settings-2']
];
const collabPages=[['new','新建讨论','square-pen'],['list','讨论记录','history'],['project','项目','folder-kanban'],['jobs','执行任务','list-checks'],['flow','工作流','workflow']];
let lastCollabPage='new',flowProject='';
function collabTabs(){
 const links=collabPages.map(([id,label,glyph])=>{
  const active=lastCollabPage===id,back=active&&current;
  return btn('page',label,back?'arrow-left':glyph,back?'current back':active?'current':'',id)
 });
 return `<div class="collab-pages" role="navigation" aria-label="协作中心">${links.join('')}</div>`
}
const status={waiting:'等待确认',skipped:'已跳过',queued:'排队中',running:'进行中',completed:'已完成',failed:'失败',paused:'已暂停',cancelled:'已取消'},kindName={chat:'Chat 对话',agent:'Agent 任务',meeting:'会议',debate:'讨论',workflow:'工作流',engineering:'工程任务',rollback:'回滚',probe:'连接测试',search:'检索'};
let S,project='local',page='home',current=null,T=null,draft,tab='history',seen=0,streams={},showIdentity=false,signature='',busy=false;
const projectObj=()=>project==='local'?S.local:S.records.find(r=>r.kind==='project'&&r.id===project);
const records=k=>S.records.filter(r=>r.kind===k&&(k==='project'||r.project_id===project)),rec=id=>S.records.find(r=>r.id===id),model=id=>S.models.find(r=>r.id===id)||S.removed_models?.find(r=>r.id===id)||{name:id},modelOptions=()=>Object.fromEntries(S.models.filter(m=>m.enabled&&projectObj().models.includes(m.id)).map(m=>[m.id,modelTitle(m)+(m.ready?'':' · 未配置')]));
const stateTag=s=>`<span class="badge"><i class="dot ${e(s)}"></i>${e(status[s]||s)}</span>`;
const money=n=>n==null?'未知':'¥'+Number(n).toFixed(n&&n<.01?5:2),colors=['#006859','#2556a5','#713b9e','#994608','#a12658','#09647c','#705a06','#5046a2'];
const avatar=(label,i=0)=>`<div class="avatar" style="--c:${colors[i%8]}">${e(label)}</div>`;
const common=(s={})=>`<div class="cols">${field('budget','本次费用上限（人民币元）',s.budget??1,'number','required min="0" step=".01"')}${field('timeout','运行超时（秒）',s.timeout||900,'number','min="15" max="7200"')}</div>${check('background','允许关闭窗口后继续在后台运行',s.background)}`;
function confirmPay(s,models){
 let paid=[...new Set(models.filter(x=>!['mock','codex'].includes(x)))];
 if(!paid.length)return true;
 if(paid.length===1&&model(paid[0]).managed){
   if(!askUser('本地千问在这台电脑上运行，不产生按次 API 费用。若有 Codex 席位，公开内容仍将发送给 OpenAI 并消耗订阅额度。确认本次使用？'))return false;
   s.paid=true;return true
 }
 const rates=paid.map(id=>{
   const m=model(id),n=Number(s.tokens||outputControl.qualityLimit(s.quality));
   if(m.input_rate==null||m.output_rate==null)return m.name+' · '+tr('请核对费率');
   const unit=(4000*m.input_rate+n*m.output_rate)/1000000;
   const foreign=m.currency&&m.currency!=='CNY'? ' (1 '+m.currency+' = '+m.fx_rate+' CNY)':'';
   return modelTitle(m)+' · '+tr('按每次 4000 输入 + '+n+' 输出估算约 '+money(unit))+foreign;
 }).join('\n');
 const warnings=[];
 if(paid.some(id=>model(id).type==='xai'&&!/grok-4\.3|non-reasoning/.test(model(id).model)))warnings.push(tr('Grok 思考用量另计，预留 4096 个思考 Token，实际费用可能更高。'));
 if(paid.some(id=>model(id).type==='xai'&&model(id).model.includes('multi-agent')))warnings.push(tr('Grok 多智能体模式按各代理的用量合计收费。'));
 if(!window.confirm([tr('本次会把任务内容发给所选服务，可能产生 API 费用。'),rates,...warnings,
   tr(`多轮讨论会发出多次请求。本地任务上限 ${money(s.budget??1)}，月度剩余 ${money(S.stats.remaining)}。实际金额取决于上下文、缓存和供应商账单。确认使用？`)].join('\n')))return false;
 s.paid=true;return true
}
function initialize(){activeTeam=null;draft=blankDiscussion()}
function blankDiscussion(){
 const d={question:'',mode:'chat',...meetingDefaults(),auto_work:false,budget:1,timeout:900,memory_ids:[],seats:[]};
 if(preference('defaults',null))customSpeechLimit.add(d);
 return d
}
function switchProject(id,destination=['home','use','new','list','jobs','project','flow','history','favorites'].includes(page)?page:'home'){
 if(id!=='local'&&!records('project').some(r=>r.id===id))return;
 changeDraftProject(id)
 refreshTop();go(destination)
}
function projectChoice(ev){
 const menu=ev.currentTarget,choice=menu.selectedOptions[0];
 // Actions are never project IDs, even while a modal is open or cancelled.
 if(choice?.dataset.action){
   menu.value=project;
   if(choice.dataset.action==='create')return recordEditor('project');
   return go('project')
 }
 if(menu.value!==project)switchProject(menu.value)
}
function refreshTop(){
 const st=S.stats;
 if(!projectObj())changeDraftProject('local');
 forgetMissingProjects()
 const ready=availableModels().filter(x=>x.id!=='mock').length;
 // Keep the native picker mounted so a polling response cannot dismiss it.
 if(!$('#project')){
   $('#top').innerHTML=`<div class="project-picker"><label for="project">${icon('layers-3')}当前项目</label>
   <select id="project" aria-label="当前项目"></select></div><div class="space"></div><div id="top-status"></div>`;
   $('#project').onchange=projectChoice
 }
 const menu=$('#project'),list=[S.local,...records('project')];
 if(menu.options.length!==list.length+2||list.some((p,i)=>menu.options[i].value!==p.id||menu.options[i].textContent!==(p.id==='local'?tr(p.name):p.name||p.title))){
   menu.innerHTML=list.map(p=>`<option ${p.id==='local'?'':'translate="no"'} value="${e(p.id)}">${e(p.name||p.title)}</option>`).join('')+
    '<hr><option data-action="create" value="__new_project__">＋ 新建项目</option><option data-action="manage" value="__manage_projects__">管理项目</option>'
 }
 if(menu.value!==project)menu.value=project;
 menu.title=menu.selectedOptions[0].textContent;
 statusBar(ready,st)
}
function clock(){if($('time'))$('time').textContent=new Date().toLocaleTimeString(NexusLocale.code,{hour12:false})}
function budget(){
 let s=S.stats;return box('本月预算',`<div class="row between"><span class="muted">可用余额</span><b class="mint mono">${money(s.remaining)}</b></div>${meter(s.month,s.monthly_limit)}<div class="row between"><small>已占用 ${money(s.month)}</small><small>上限 ${money(s.monthly_limit)}</small></div>`,'wallet')
}
function go(p){
 if(!S)return;
 body.onscroll=null;
 playback.leave();
 page=p==='collab'?lastCollabPage:p;current=null;T=null;body.scrollTop=0;
 if(page==='flow')sourceId='';
 if(page==='new')suggestion.enter();
 paint();
 if(page==='new')suggestion.focus()
}
function paint(){
 const inCollab=collabPages.some(([id])=>page===id);
 if(inCollab)lastCollabPage=page;
 // Re-entering a tab must not wipe its canvas or show a different project's nodes.
 if(page==='flow'&&(!flow||flowProject!==project)){resetFlow();flowProject=project}
 const section=inCollab?'collab':['chat','agent'].includes(page)?'use':page;
 const onBoard=page==='use'&&!T;
 shellView(inCollab,onBoard,section);
 if(!(T?.kind==='chat'&&$('.chat-compose #reply')?.dataset.key===chatKey()))foot.innerHTML='';
 right.innerHTML=budget()+box('最近任务',jobs(S.jobs.filter(j=>j.project===project).slice(0,4),true),'history');
 if(T)taskView();
 else if(page==='use')modelBoard();
 else if(page==='new')compose();
 else if(page==='chat')chatLobby();
 else panels();
 polish();
 if(inCollab)$('#tabs .current').scrollIntoView({block:'nearest',inline:'nearest'})
}
function jobs(rows,compact=false){
 return rows.length?`<div class="stack">${rows.map(j=>`<div class="item"><div class="row">${stateTag(j.status)}<small>${e(kindName[j.kind])}</small><div class="space"></div>${!compact?`<small>${e(j.created.replace('T',' '))}</small>`:''}</div>
 <p translate="no">${e(j.question.slice(0,compact?40:160))}</p>${j.status==='running'?meter(j.progress):''}<div class="row">${btn('open','查看','arrow-up-right','',j.id)}${compact?'':btn('delete','','trash-2','bare',j.id,'删除历史')}${j.status==='completed'&&!compact?btn('rate','评价','star','bare',j.id)+(j.kind==='debate'?btn('duplicate','复制设置','copy','bare',j.id):''):''}</div></div>`).join('')}</div>`:empty('暂无任务记录')
}
function layout(el){body.innerHTML=`<div class="wrap">${el}</div>`}
function overview(){draftSummary(discussionDraft())}
const preset=['战略分析师','独立评审者','数据验证专家','风险管理者','逻辑质疑者','工程执行者','软件架构师','科研顾问','教育规划顾问','职业发展顾问'];
function seatRoles(role){
 const current=role==='参与者'?'':role||'';
 const extra=[...new Set([...records('role').map(x=>x.title),current])].filter(x=>x&&x!=='无'&&!preset.includes(x));
 return ['',...preset,...extra].map(name=>
  `<option value="${e(name)}"${name===current?' selected':''}${extra.includes(name)?' translate="no"':''}>${e(name||'无')}</option>`).join('')
}
function compose(){
 if(disconnected()){layout(title('新建讨论')+disconnectedPanel());return}
 if(!availableModels().length){layout(title('新建讨论')+empty('当前项目没有可用的模型，请检查项目授权。')+btn('page','项目中心','folder-kanban','','project'));return}
 const d=discussionDraft();
 for(const seat of d.seats)if(!model(seat.model).enabled||!allowedModel(model(seat.model)))seat.model='';
 const modes=[['chat','Chat','一起讨论','messages-square'],['work','Work','先讨论，再分工','list-checks'],['duel','辩论','正反方自由换边','scale']];
 const duel=d.mode==='duel',work=d.mode==='work',countKey=duel?'rounds':'speeches';
 const restore=activeTeam&&hasDiscussionContent(draft)?btn('originalDraft','继续原草稿','undo-2','bare'):'';
 const undo=draftUndo.has(d)?btn('undoDraft','撤销','undo-2','bare'):'';
 const heading=title('新建讨论','',restore+undo+btn('kitShelf','讨论模板','layout-template','bare','templates')+btn('reset','重置','rotate-ccw','bare'));
 const countLabel=duel?'最大回合数':'AI 总发言次数';
 const explanation=duel?'正反方各发言一次为一回合。全部同侧时提前结束。':'所有 AI 共享次数，你的发言不计入。';
 const limits=`<div class="meeting-limit"><div class="row"><label for="${countKey}">${countLabel}</label>
  <input id="${countKey}" name="${countKey}" type="number" required min="1" max="${duel?50:100}" step="1" value="${e(d[countKey])}">
  <small>${explanation}</small></div>
  ${work?`<div class="work-opt">${check('auto_work','不修改分工，讨论结束后自动执行',d.auto_work)}
   <small>不勾选时，先确认分工再执行。每个执行席分工调用一次，每项成果再调用一次。</small></div>`:''}</div>`;
 const contextTools=[
   ['background','补充背景','list-plus',[d.facts,d.position,d.reasons,d.goal,d.resources,d.time_limit,d.hypotheses].filter(x=>x?.trim()).length],
   ['memory','引用资料'+(d.memory_ids.length?` (${d.memory_ids.length})`:''),'paperclip',d.memory_ids.length]
 ];
 const sideHeader=(side,label)=>`<div class="side-head" data-side="${side}" role="group" aria-label="${label}">
   <b>${label}</b><small></small>
   ${btn('add','添加模型','plus','side-add',side,side==='pro'?'为正方添加模型':'为反方添加模型')}</div>`;
 const seatCard=(s,i)=>{
   const m=model(s.model);
   s.side=s.side||(i%2?'con':'pro');
   const status=s.model?modelHealth(m):'<small>请选择模型</small>';
   return `<div class="card seat" data-i="${i}">
   <div class="identity">${avatar(String.fromCharCode(65+i),i)}
   <select data-model-picker class="modelsel" name="model" aria-label="席位模型">${s.model?'':'<option value="" selected>请选择模型</option>'}${groupedOptions(s.model)}</select>
   ${btn('minus','','x','bare',i,'移除席位')}</div>
   <label class="seat-role"><span>角色</span><select aria-label="角色" name="role">${seatRoles(s.role)}</select></label>
   <div class="row seat-options">${duel?`<select class="side-select ${s.side}" aria-label="初始立场" name="side">${opts({pro:'正方',con:'反方'},s.side)}</select>`:''}
   <span title="不向本席提供个人立场、理由和授权资料">${check('blind','屏蔽个人资料',s.blind)}</span>
   ${m.type==='deepseek'?check('thinking','思考模式',s.thinking):''}
   ${status}</div></div>`
 };
 const sameModel=new Set(d.seats.map(s=>JSON.stringify([model(s.model).base_url,model(s.model).model]))).size===1;
 const hint=d.seats.some(s=>!model(s.model).ready)?'所选席位未就绪，请先配置或更换模型':
   d.seats.some(s=>s.model==='mock')?'包含离线模拟，不能作为真实决策依据。':
   sameModel&&d.seats.length>1?'当前使用同一模型。可在「模型使用」添加其他厂商的模型。':'发言对全部参会者公开。';
 layout(`<div class="discussion">${heading}
 <div class="composer">
 <div class="sample-line"><label for="question">${duel?'辩题是什么？':work?'希望大家完成什么？':'你想讨论什么？'}</label>
  <div class="sample-hints">${btn('shuffleExample','换一个','shuffle','bare')}<button type="button" class="bare" data-a="example"><kbd>Tab</kbd>载入示例</button></div>
 </div>
 <textarea id="question" name="question" maxlength="24000" rows="3" aria-label="核心问题" placeholder="">${e(d.question)}</textarea>
 <div class="toolbar">${contextTools.map(([id,t,i,active])=>btn('context',id==='background'&&active?tr(t)+' ('+active+')':t,i,active?'chosen':'',id)).join('')}<div class="discussion-controls">
  ${btn('outputControl','输出控制','sliders-horizontal','bare')}${btn('limits','费用与时限','wallet','bare')}
 </div><small>可选</small></div></div>
 <div class="mode" role="group" aria-label="讨论方式">${modes.map(([id,t,sub,i])=>`<button type="button" data-a="mode" data-v="${id}" class="${d.mode===id?'on':''}" aria-pressed="${d.mode===id}" title="${sub}">${icon(i)}<span><b>${t}</b><small>${sub}</small></span></button>`).join('')}</div>
 <div class="row discussion-people"><h2>参与者</h2>${badge(d.seats.length+' / 8')}<div class="space"></div>
 ${btn('kitShelf','选择团队','users','bare','teams')}${btn('roles','管理角色','contact-round','bare')}${duel||d.seats.length>=8?'':btn('add','添加模型','plus',d.seats.length?'':'primary')}</div>
 <small id="meeting-note" class="gold" role="status" hidden></small>
 <div class="seatgrid${duel?' split-seats':''}">
 ${duel?sideHeader('pro','正方')+sideHeader('con','反方'):''}
 ${d.seats.map(seatCard).join('')}</div>
 <div class="row discussion-hint"><small>${icon('info')}${d.seats.length?hint:duel?'在正方和反方分别添加模型，每方至少一位。':'点击「添加模型」选择参与者，可一次选择多个。'}</small>${btn('page','模型使用','panels-top-left','bare','use')}</div>
 ${limits}${work?deliveryOptions(d):''}</div>`);
 positionSeats(d);
 $('.discussion').addEventListener('input',()=>clearDraftUndo(d),true);
 $('#question').oninput=ev=>{d.question=ev.target.value;ev.target.setCustomValidity('')};
 suggestion.attach();
 $('#'+countKey).oninput=ev=>{
  d[countKey]=ev.target.value;
  if(!duel)customSpeechLimit.add(d);
  meetingPreview(d)
 };
 if(work)$('.meeting-limit [name=auto_work]').onchange=ev=>{d.auto_work=ev.target.checked;overview();polish()};
 if(work)bindWorkTools(d);
 if(work)bindDelivery(d);
 $$('.seat').forEach((el,i)=>{
   el.oninput=ev=>{
     const n=ev.target;
     d.seats[i][n.name]=n.type==='checkbox'?n.checked:n.value;
     if(n.name==='blind')meetingPreview(d);
     if(n.name==='model'){d.seats[i].thinking=false;paint()}
     if(n.name==='side'){
      n.className='side-select '+n.value;
      positionSeats(d);overview();polish();
      el.scrollIntoView({block:'nearest'})
     }
   }
 });
 foot.innerHTML=`<div class="discussion-actions">
 <div id="start-cost" aria-live="polite"></div><div class="discussion-start"><small>Ctrl + Enter</small>${btn('start',duel?'开始辩论':'开始讨论','arrow-up-right','primary')}</div></div>`;
 overview()
}
function streamView(){
 if(T?.kind==='meeting')return meetingStream();
 let el=$('#live');if(!el)return;
 playback.render(T,streams,el)
}
function taskView(){
 if(T.kind==='meeting')return meetingView(T);
 if(T.kind==='chat')return chatView();
 let s=T.state,r=T.result,d=T.spec,h=s.history||[],seats=s.seats||d.seats||[],anonymous=concealed(T),deb=T.kind==='debate',finished=T.status==='completed',active=['running','queued'].includes(T.status),ended=T.status==='cancelled';
 let label=x=>!x?'':anonymous?'席位 '+x.id:`${x.id} · ${model(x.model).name}`;
 let controls=`${stateTag(T.status)}${active?btn('pause','暂停','pause'):!finished&&!ended&&!s.confirm?btn('resume',T.status==='failed'?'重试':'恢复','play'):''}${deb&&!ended&&!finished?btn('finish','结束讨论','square'):''}${!ended&&!finished?btn('cancel','取消任务','x','bare'):''}`;
 let heading=`<div class="row">${deb?btn('page','讨论记录','arrow-left','bare','list'):''}${badge(kindName[T.kind])}${controls}<div class="space"></div>${active?btn('outputControl','输出控制','sliders-horizontal','bare'):finished?btn('exportAll','导出全文','download'):''}${deb&&d.anonymous!==false&&finished?btn('reveal',showIdentity?'隐藏身份':'揭示身份','eye','bare'):''}</div><h2 translate="no">${e(T.question)}</h2>${T.error?`<div class="item gold">${e(T.error)}</div>`:''}${!finished?meter(T.progress):''}`;
 let usage=T.usage,taskCost=usageTotals(T).used,tokens=usage.reduce((a,b)=>a+(b.input_tokens||0)+(b.output_tokens||0),0);
 right.innerHTML=(deb?box(`参与席位 · 第 ${s.round||0} 轮`,seats.map(x=>`<div class="row">${seatMark(T,x.id,x.model)}<div><b ${anonymous?'':'translate="no"'}>${e(label(x))}</b><br><small>${e(anonymous?'匿名评审':x.role)} · ${x.blind?'盲评':'知情'}</small></div><div class="space"></div>${!ended?btn('seat','','ellipsis','bare',x.id,'调整席位'):''}</div><hr>`).join('')+(!ended?btn('invite','添加席位','plus','bare'):'')+(seats.some(x=>x.model==='mock')?'<p class="gold">包含离线演练</p>':new Set(seats.map(x=>JSON.stringify([model(x.model).base_url,model(x.model).model]))).size<2?'<p class="gold">同一模型配置</p>':''),'users')+
 box('讨论摘要', [['模型共识',s.consensus],['待解决争议',s.disagreements],['待核实',s.pending],['本人认可',s.accepted?[s.accepted]:[]],['最终行动',s.decision?[s.decision]:[]],['实际引用',(s.memories||[]).map(x=>x.title)]].map(([k,rows])=>`<small>${k}</small><p ${rows?.length?'translate="no"':''}>${e(rows?.join('；')||'暂无')}</p>`).join(''),'notebook-tabs'):'')+
 box('任务统计',`${meter(T.progress)}<div class="row between"><span>已完成</span>${T.progress}%</div><p>已记录 Token　${tokens}</p><p>调用次数　${usage.length}</p><p>API 占用　${money(taskCost)}</p>${btn('showUsage','费用明细','receipt','bare',T.id)}<small>订阅调用费用单列。未知用量未计入 Token。</small>`,'activity')+budget();
 let content='';
 if(deb){
  content=`<div class="row"><div class="seg">${[['history','发言记录'],['compare','并列对照'],['report','决策报告']].map(([k,t])=>btn('tab',t,'',tab===k?'on':'',k)).join('')}</div><div class="space"></div>${btn('verify','核查证据','search','bare')}${s.report?btn('exportReport','导出','download','bare')+btn('archive','归档','archive','bare'):''}</div>`;
  const speech=x=>{
   let i=x.seat?x.seat.charCodeAt(0)-65:0,k=colors[i%8],fields=Object.entries(x.fields||{}).filter(([k,v])=>v&&k!=='缺证暂停');
   return `<article class="card speech" style="--c:${k}"><div class="row">${x.seat&&['independent','public','cross'].includes(x.stage)?seatSpeaker(T,x.seat,x.model):icon(x.stage==='user'?'user':'info')+'<b>'+e(x.stage==='user'?'我':x.seat?tr('席位 '+x.seat):'系统')+'</b>'}${badge(({independent:'独立分析',cross:'交叉质疑',public:'公开意见',user:'参与',system:'提示',error:'调用异常'})[x.stage]||x.stage)}${x.private?badge('限本组','warn'):''}<div class="space"></div><small>#${x.id}</small>${btn('branch','','git-branch','bare',x.id,'从此处建立讨论分支')}</div><hr><div class="markdown">${fields.length?fields.map(([t,v])=>`<div class="field">${e(tr(t==='新增'?'新增信息':t))}</div>${markdown(v)}`).join(''):markdown(x.text)}</div></article>`
  };
  if(tab==='report')content+=s.report?`<article class="card">${reportCredit(T)}<div class="markdown">${reportBody(T)}</div></article>`:empty('讨论结束后生成报告','file-text');
  else if(tab==='compare')content+=[...new Set(h.map(x=>x.round))].map(n=>`<h3>第 ${n} 轮</h3><div class="grid">${h.filter(x=>x.round===n).map(speech).join('')}</div>`).join('');
  else content+=h.map((x,i)=>(!i||x.round!==h[i-1].round?`<h3>第 ${x.round} 轮</h3>`:'')+speech(x)).join('');
 }else{
  if(T.kind==='agent')content+='<div class="row">'+workMember(model(d.model),'主办',true)+(d.members||[]).slice(1).map((mid,i)=>workMember(model(mid),'协作 '+(i+1))).join('')+workMember(model(d.reviewer),'复核')+'</div><small>本次只生成文字。任何“测试通过”或“已执行”的说法都需要另行核实，工作台未在此任务中运行代码或写入文件。</small>';
  if(T.kind==='probe')content+='<div class="row">'+badge(model(d.model).name)+(finished?badge('收到模型回复','green')+btn('openChat','开始对话','message-square','primary',d.model)+btn('join','加入讨论','users','',d.model):'')+btn('page','返回模型使用','arrow-left','','use')+'</div>';
  if(s.phase&&T.kind!=='agent')content+=`<h3>${e(s.phase)}</h3>`;
  if(s.confirm)content+=`<div class="card stack"><b class="gold">${e(s.confirm.message)}</b><div class="row">${btn('approve','确认此步骤','check','primary')}${s.confirm.can_skip?btn('skip','跳过写回'):''}${btn('cancel','取消任务')}</div></div>`;
  if(s.diff)content+=`<div><h3>文件差异</h3><pre>${e(s.diff)}</pre></div>`;
  if(s.patch)content+=`<div class="row">${btn('patch','导出 Git 补丁','download')}<small>${e(s.git_summary)}</small></div>`;
  for(let [k,t] of Object.entries({path:'工作副本路径',analyses:'独立调查',challenges:'交叉质疑',reviews:'审查意见',changes:'修改说明',test_files:'待测试源码'})){
   if(s[k])content+=`<details><summary>${t}</summary>${engineeringReply(T,k,s[k])}</details>`
  }
  if(T.kind==='agent'&&s.nodes){
   const steps=[['计划','任务计划',d.model],...(d.members||[]).slice(1).map((mid,i)=>['贡献'+(i+1),'成员贡献 '+(i+1),mid]),['执行','初稿',d.model],['复核','复核意见',d.reviewer],['交付','最终交付',d.model]];
   for(const [id,name,mid] of steps){
    const x=s.nodes[id];if(!x)continue;
    const expanded=!finished||id==='交付';
    content+=`<details class="card" ${expanded?'open':''}><summary>${speaker(T,mid,name)}　${stateTag(x.status)}</summary><div class="markdown">${markdown(x.output)}</div></details>`
   }
  }else if(T.kind==='workflow'&&s.duels)content+=duelWorkflow(T);
  else if(s.nodes)content+=`<div class="grid">${Object.entries(s.nodes).map(([id,x])=>`<div class="item">${stateTag(x.status)} ${e(id)}${workflowReply(T,id,x)}</div>`).join('')}</div>`;

  if(T.kind==='workflow')content+=btn('inspectFlow','查看执行画布','workflow');
  if(r.items)content+=sources(r.items);
  else if(r.summary&&T.kind!=='agent'&&!(T.kind==='workflow'&&s.duels&&r.outputs&&Object.keys(r.outputs).length))content+=`<div class="card">${T.kind==='probe'?speaker(T,d.model):''}<div class="markdown">${markdown(r.summary)}</div></div>`;
  if(s.test||r.test)content+=`<pre>${e(s.test||r.test)}</pre>`;
  if(r.backup||(T.kind==='engineering'&&s.apply_started&&!active))content+=btn('rollback','申请回滚','undo-2','danger');
  content+=`<details><summary>详细结果与检查点</summary><pre>${e(JSON.stringify({state:s,result:r},null,2))}</pre></details>`;
 }
 layout(`<div class="stack">${heading}${content}<div id="live" class="stack"></div></div>`);
 streamView();
 let presetAction=$('#interaction')?.value,txt=$('#reply')?.value||'',target=$('#target')?.value;
 if(deb&&!ended){
  foot.innerHTML=`<div class="row"><select id="target" aria-label="指定席位">${opts({'':'全体席位',...Object.fromEntries(seats.map(x=>[x.id,label(x)]))},target)}</select><select id="interaction" aria-label="操作">${opts({ask:'插话追问',rethink:'重新论证',evaluate:'评价观点',counterfactual:'反事实分析',evidence:'补充证据',continue:'继续一轮',accept:'明确认可',decision:'最终决定'},presetAction)}</select><small>公开发言将进入后续讨论</small></div><div class="row"><textarea id="reply" placeholder="输入追问、反驳或新证据…">${e(txt)}</textarea>${btn('send','提交','send','primary')}</div>`;
  if(!anonymous)decorateModelPicker($('#target'),id=>model(seats.find(x=>x.id===id)?.model))
 }else foot.innerHTML=(T.kind==='agent'?btn('page','返回模型使用','arrow-left','','use'):btn('page','返回任务列表','list','','jobs'))+`<div class="space"></div>`+(finished?btn('rate','评价本次任务','star','',current):'');
}
async function reload(full=false,with_drafts=false){
 Object.assign(S,await api('snapshot',with_drafts?{full,with_drafts}:{full}));refreshTop();refreshHealth();syncNotices()
}
let lastPaintRequest=0,nextRequest=0;
async function refreshTask(force=false){
 const key=current,req=++nextRequest;if(!key)return;
 const t=await api('task',{id:key,since:seen,viewing:!document.hidden,live_only:true});
 if(current!==key||req<lastPaintRequest)return;
 lastPaintRequest=req;
 force=force||!T;
 // A freshly branched discussion may not have reached the jobs snapshot yet.
 if(force)page=({chat:'chat',agent:'agent',debate:'list',meeting:'list'})[t.kind]||'jobs';
 if(t.status!=='completed')showIdentity=false;
 T=t;for(let ev of t.events){if(ev.id<=seen)continue;let v=ev.body;seen=ev.id;if(ev.kind==='start')streams[v.key]={seat:v.seat,text:''};if(ev.kind==='delta'&&streams[v.key])streams[v.key].text+=v.text;if(ev.kind==='end')delete streams[v.key]}
 if(!['running','queued'].includes(T.status))streams={};
 let sig=JSON.stringify([t.updated,t.progress,t.status,t.state.history?.length,Object.values(t.state.duels||{}).map(d=>d.count),t.usage.map(u=>[u.status,u.amount,u.hold]),t.error,t.state.phase,t.floor?.phase,t.floor?.seq,t.floor?.ready,t.floor?.posts?.length]);
 if(force||signature!==sig){
  let bottom=body.scrollHeight-body.scrollTop-body.clientHeight<70,top=body.scrollTop;
  let focused=$('#reply')&&document.activeElement===$('#reply'),pos=$('#reply')?.selectionStart,end=$('#reply')?.selectionEnd;
  signature=sig;if(force)paint();else{taskView();polish()}
  if(focused&&$('#reply')&&document.activeElement!==$('#reply')){$('#reply').focus();$('#reply').setSelectionRange(pos,end)}
  if(t.kind!=='meeting')body.scrollTop=(bottom&&!force||force&&t.kind==='chat')?body.scrollHeight:top
 }else streamView()
}
let chatReturn='use';
async function openTask(id){
 if(!current||page!=='chat')chatReturn=!current&&['jobs','home','history','favorites'].includes(page)?page:'use';
 if($('#job-filter')){activityState().top=body.scrollTop;body.onscroll=null}
 current=id;showIdentity=false;seen=0;streams={};signature='';tab='history';T=null;
 if($('.chat-compose #reply')?.dataset.key!==chatKey())foot.innerHTML='';
 body.scrollTop=0;await refreshTask(true)
}
async function launch(kind,spec,onCreated){
 const origin=project,originPage=page,originTask=current;
 const id=await api('create',{kind,spec:{project_id:origin,...spec}});
 onCreated?.();
 await reload();
 if(project===origin&&page===originPage&&current===originTask)await openTask(id)
}
async function control(action,command){
 const source=current,id=await api('control',{id:source,action,command});
 if(current!==source)return;
 if(id!==current)await openTask(id);else{await refreshTask();toast('已提交')}
}
const cmd=(action,data={})=>control('command',{action,...data});
function context(v){
 const d=discussionDraft();
 if(v==='memory'){
  let items=[...records('memory'),...records('doc')];
  return modal('引用授权资料',`<small>仅在所有参与模型均获授权且未过期时使用。盲评不读取个人资料。上传后仍需授权及勾选。</small>${btn('upload','上传新附件','paperclip')}${items.map(r=>check(r.id,r.title+' · '+(r.models.map(m=>model(m).name).join('、')||'仅本地'),d.memory_ids.includes(r.id))).join('')||empty('未添加资料')}`,a=>{clearDraftUndo(d);d.memory_ids=items.filter(r=>a[r.id]).map(r=>r.id);paint()})
 }
 const fs={facts:'已知事实（所有席位可见）',position:'我的当前立场',reasons:'我的判断依据',time_limit:'时间限制',resources:'资源限制',goal:'长期目标',hypotheses:'需要验证的假设'};
 modal('补充背景','<div class="cols">'+Object.entries(fs).map(([k,t])=>field(k,t,d[k]||'','area')).join('')+'</div>',a=>{clearDraftUndo(d);Object.assign(d,a);paint()},'保存',true)
}
function seatEditor(id){
 let seats=T.state.seats||T.spec.seats,x=seats.find(x=>x.id===id);
 if(x)return modal('调整席位 '+id,field('role','新的角色',x.role)+btn('remove','移除该席位','user-minus','danger',id),a=>cmd('role',{target:id,role:a.role}));
 let next='ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find(c=>!seats.some(x=>x.id===c)&&!T.state.history?.some(x=>x.seat===c||x.members?.some(m=>m.id===c)));
 modal('新增席位 '+next,modelField('model','模型','codex')+field('role','角色','独立评审者')+check('blind','盲评')+check('thinking','DeepSeek 思考模式'),a=>{
   if(!model(a.model).ready)throw Error('请先配置模型再加入讨论');
   let s={...T.spec};if(!confirmPay(s,[a.model]))return false;
   return cmd('add',{seat:{id:next,...a},paid:s.paid})
 })
}
async function act(a,v,el){
 if(a.startsWith('privacy'))return privacyAction(a,v);
 const d=discussionDraft();
 switch(a){
  case 'page':
   go(v);
   if(el.closest('.collab-pages')&&document.activeElement!==$('#question'))$('#tabs .current')?.focus({preventScroll:true});
   return;
  case 'new':initialize();return go('new');
  case 'right':
   if(!T&&page==='new'&&!matchMedia('(max-width:1100px)').matches){
    remember('overview',!$('main').classList.toggle('overview-closed'));return
   }
   $('main').classList.toggle(matchMedia('(max-width:1100px)').matches?'inspect':'hide');return;
  case 'sidebar':return toggleNav();
  case 'refresh':await reload(true);if(current)return refreshTask(true);return paint();
  case 'close':return closeDialog();
  case 'stop':
   if(!S.jobs.some(working)&&!askUser('将取消所有项目中已暂停的任务，并停用全部定时计划。确定继续？'))return;
   await api('stop');await reload(true);if(current)await refreshTask(true);else paint();toast('已停止所有任务并禁用定时计划');return;
  case 'context':return context(v);
  case 'showUsage':if(T?.id===v){modal('费用明细',usagePanel(T),null,'',true);dlg.querySelector('details').open=true}return;
  case 'costDetails':
  case 'limits':return modal('费用与时限',billingBreakdown(d)+common(d),x=>{clearDraftUndo(d);Object.assign(d,x);paint()});
  case 'example':return suggestion.accept();
  case 'shuffleExample':return suggestion.shuffle();
  case 'outputControl':return outputControl.open();
  case 'exportAll':return exportDialog(T);
  case 'exportOne':return exportDialog(T,Number(v));
  case 'findSeat':return focusSeat(v);
  case 'undoDraft':return restoreDraft(d);
  case 'originalDraft':activeTeam=null;break;
  case 'reset':resetDiscussion(d);break;
  case 'mode':
   if(!['chat','work','duel'].includes(v)||d.mode===v)return;
   clearDraftUndo(d);d.mode=v;d.auto_work=false;
   paint();
   return suggestion.focus();
  case 'minus':if(d.seats.length){
   const prior=snapshotDraft(d);
   d.seats.splice(+v,1);rememberDraft(d,prior)
  }break;
  case 'add':return pickParticipants(d,v);
  case 'start':{
    if(!d.question.trim()){
     const input=$('#question');input.focus();input.setCustomValidity(tr('请先填写议题或任务。'));return input.reportValidity()
    }
    const field=$('.meeting-limit input[type=number]');
    if(!field.reportValidity())return;
    const spec={...d,live_floor:true,speeches:d.mode==='duel'?4:Number(d.speeches),rounds:d.mode==='duel'?Number(d.rounds):3,
     auto_work:d.mode==='work'&&!!d.auto_work,seats:d.seats.map((s,i)=>({...s,id:String.fromCharCode(65+i)}))};
    if(d.mode!=='work'){delete spec.deliverable;delete spec.work_query}
    const issue=meetingProblem(d)||previewTools(d).issue;
    if(issue){$(issue.target)?.focus();return toast(issue.message)}
    const ids=spec.seats.map(x=>x.model);
    ids.forEach(selectedModel);
    if(confirmPay(spec,ids)){
      const owner=project,team=activeTeam,snapshot=JSON.stringify(d);
      await launch('meeting',spec,()=>submittedDraft(owner,team,d,snapshot))
    }
    return
  }
  case 'open':if(dlg.open)closeDialog();return openTask(v);
  case 'pause':case 'resume':return control(a);
  case 'cancel':if(askUser('确定取消此任务？取消后无法恢复。'))await control(a);return;
  case 'finish':return cmd('finish');
  case 'branch':if(askUser('从该发言新建分支并按原授权和预算运行？'))await control('branch',{id:v});return;
  case 'reveal':showIdentity=!showIdentity;break;
  case 'tab':tab=v;break;
  case 'send':{
    let text=$('#reply').value.trim(),target=$('#target').value,action=$('#interaction').value;
    if(!text&&!['continue','rethink'].includes(action))throw Error('请先输入发言');
    if(action==='accept'&&!askUser('确定标记为你本人明确认可的共识？'))return;
    if(action==='evidence')return modal('补充证据',field('text','证据',text,'area')+field('source','来源或链接')+field('date','日期','','date')+field('locator','页码或引用位置'),async x=>{await cmd(action,{...x,target});$('#reply').value=''},'提交');
    await cmd(action,{text,target});$('#reply').value='';return
  }
  case 'invite':case 'seat':return seatEditor(v);
  case 'remove':closeDialog();return cmd('remove',{target:v});
  case 'approve':case 'skip':if(a==='skip'||askUser(T.state.confirm.message))await cmd(a,{token:T.state.confirm.token});return;
  case 'exportReport':return download('决策报告.md',T.state.report);
  case 'patch':return download(current+'.patch',T.state.patch);
  case 'delete':if(askUser('删除该记录及对应历史？独立备份及成本账本仍保留。')){await api('delete',{id:v});if(dlg.open)closeDialog();chatDrafts.delete(project+'/'+v);await reload(true);paint()}return;
  default:if(typeof libraryActions!=='undefined'&&Object.hasOwn(libraryActions,a))return libraryActions[a](v,el);
   if(Object.hasOwn(studioActions,a))return studioActions[a](v,el);
   if(Object.hasOwn(meetingActions,a))return meetingActions[a](v,el);
   if(Object.hasOwn(workspaceActions,a))return workspaceActions[a](v);
   if(Object.hasOwn(noticeActions,a))return noticeActions[a](v,el);
   if(Object.hasOwn(assistantActions,a))return assistantActions[a](v,el);return panelAction(a,v)
 }
 paint()
}
document.addEventListener('click',async ev=>{
 if(ev.defaultPrevented)return;
 let el=ev.target.closest('[data-a]');if(!el||el.disabled)return;
 el.disabled=true;
 try{await act(el.dataset.a,el.dataset.v,el)}catch(ex){console.error(ex);toast(ex.message)}finally{el.disabled=el.dataset.disabled==='true'}
});
document.addEventListener('keydown',ev=>{if(!ev.defaultPrevented&&!dlg.open&&!ev.isComposing&&ev.key==='Enter'&&ev.ctrlKey)$(page==='home'?'[data-a=homeSend]':current&&T?.kind==='chat'?'[data-a=say]':current?'[data-a=send]':page==='chat'?'[data-a=askFirst]':'[data-a=start]')?.click()});
async function boot(){
 try{
 S={};await reload(true,true);initialize();draftStore.restore(S.draft_store);delete S.draft_store;if(!openSection())paint();setInterval(clock,1000);
 let tick=0;
 setInterval(async()=>{
 if(busy)return;busy=true;
 try{
  const previousStatus=T?.status;
  if(current)await refreshTask();
  const justFinished=T?.status==='completed'&&previousStatus!=='completed';
  if(justFinished||tick++%5===0){
   let prev=S.jobs.map(j=>j.status+j.progress).join();await reload();
   if(!current&&['jobs','home','list','cost','log'].includes(page)&&!dlg.open&&prev!==S.jobs.map(j=>j.status+j.progress).join())repaintActivity()
  }
 }catch(err){if(!dlg.open)toast('本地服务暂时不可用，正在尝试重新连接')}finally{busy=false}
 },750)
 }catch(err){layout(empty(err.message+'，请刷新或重启本地服务'));console.error(err)}
}
function openSection(){
 const section=location.hash.slice(1);
 if(!S?.models||!['use','chat','agent','models','add-model'].includes(section))return false;
 if(section!=='use')history.replaceState(null,'','#use');
 go('use');
 if(section==='add-model')configure('new');
 return true
}
window.addEventListener('hashchange',openSection);
window.addEventListener('DOMContentLoaded',privacyBoot)

