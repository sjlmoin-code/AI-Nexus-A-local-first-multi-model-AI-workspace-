'use strict';
function comparePanel(){
 let jobs=S.jobs.filter(j=>j.project===project&&['debate','meeting'].includes(j.kind)&&j.status==='completed');
 if(jobs.length<2)throw Error('至少需要两次已完成的讨论');
 let options=Object.fromEntries(jobs.map(j=>[j.id,j.created.slice(5,16).replace('T',' ')+' · '+j.question.slice(0,35)]));
 modal('对照两次讨论',field('a','讨论 A',jobs[0].id,options)+field('b','讨论 B',jobs[1].id,options),async x=>{
  if(x.a===x.b)throw Error('请选择不同讨论');
  let [a,b]=await Promise.all([x.a,x.b].map(id=>api('task',{id})));
  const keys=['question','facts','resources','time_limit','goal','hypotheses','mode','quality','seats','memory_ids'];
  let same=keys.every(k=>JSON.stringify(a.spec[k])===JSON.stringify(b.spec[k]));
  function cell(t){
   let cost=t.usage.reduce((n,c)=>n+(c.amount??c.hold??0),0);
   if(t.kind==='meeting')return `<div class="stack"><small>${e(t.created)} · ${e(activityLabel({...t,mode:t.spec.mode}))} · ${money(cost)}</small><div class="card" translate="no">${e(t.question)}</div>${t.state.history.filter(h=>['chat','duel'].includes(h.stage)).slice(0,t.spec.seats.length).map(h=>`<div class="item">${seatSpeaker(t,h.seat,h.model)}<p translate="no">${e(h.text)}</p></div>`).join('')}</div>`;
   return `<div class="stack"><small>${e(t.created)} · ${t.usage.length} 次调用 · API 占用 ${money(cost)}</small><div class="card">${e(t.question)}<hr>原有立场　${e(t.spec.position||'无')}</div>${(t.state.history||[]).filter(h=>h.stage==='independent').map(h=>`<div class="item">${seatSpeaker(t,h.seat,h.model)} ${badge(h.blind?'盲评':'知情','green')}<p translate="no">${e(h.fields?.观点||h.text)}</p><small translate="no">${e(h.fields?.证据)}</small></div>`).join('')}<details><summary>最终决策报告</summary>${reportCredit(t)}<div class="markdown">${reportBody(t)}</div></details></div>`
  }
  modal('首轮对照',`<p>${same?'问题、席位和主要背景字段一致。输入资料版本、采样及模型更新仍可能影响结果。':'问题、席位、模式或背景有差异，不能把变化单独归因于用户立场。'}</p><div class="cols">${cell(a)}${cell(b)}</div>`,null,'',true);return false
 },'并列分析')
}
function adviser(){
 let rows=records('rating'),results=[],scores=new Map();
 for(let r of rows){
  if(r.who==='mock'||!model(r.who).ready)continue;
  let g=scores.get(r.who)||{total:0,wrong:0,good:0,n:0};
  g.total+=Number(r.total);g.wrong+=Number(r.wrong);g.n++;g.good+=Number(r.valid);scores.set(r.who,g)
 }
 let rank=Array.from(scores,([id,g])=>({id,...g})).filter(g=>g.total>=5&&g.n>=2).sort((a,b)=>a.wrong/a.total-b.wrong/b.total);
 if(rank.length)results.push(`在有至少 2 次人工评价且核查过至少 5 个事实的模型中，${model(rank[0].id).name} 的样本错误率最低（${rank[0].wrong} / ${rank[0].total}）。可先让它独立分析，再用另一厂商盲审。样本难度可能不同。`);
 const stats=(S.stats.by_model||[]).filter(x=>x.calls>=3&&x.model_id!=='mock');
 let lag=stats.filter(r=>r.failures/r.calls>.25),slow=stats.sort((x,y)=>y.avg_ms-x.avg_ms)[0];
 if(lag.length)results.push('本月 '+lag.map(x=>model(x.model_id).name).join('、')+' 的失败占比高于四分之一。建议复核连接和预算后再设置定时会议。');
 if(slow?.avg_ms>30000)results.push(`本月 ${model(slow.model_id).name} 的平均耗时为 ${Math.round(slow.avg_ms/1000)} 秒，建议先并行独立作答，避免串行等待。`);
 if(S.stats.monthly_limit>0&&S.stats.remaining/S.stats.monthly_limit<.25)results.push('本月预算余额低于四分之一，建议先采用经济模式和较短的附件摘录。');
 let failures=S.jobs.filter(j=>j.project===project&&j.kind==='workflow'&&j.status==='failed');
 if(failures.length>=2)results.push(`本项目有 ${failures.length} 次工作流失败。请从执行任务对照失败节点及其输入。`);
 return `<div class="card"><h3>基于记录的优化建议</h3>${results.map(t=>`<p>${e(t)}</p>`).join('')||'<small>还没有足够证据建议更改配置。先在已完成的任务中添加人工复核。</small>'}</div>`
}

const category={project:'项目',doc:'资料',memory:'记忆',growth:'成长记录',decision:'决策',schedule:'定时任务',role:'角色',flow:'工作流'};
const modelsForm=(arr=[],retain=false)=>{
 const available=modelOptions();
 if(retain)for(const id of arr)if(model(id).id&&!model(id).enabled&&allowedModel(model(id)))available[id]=model(id).name+' · 已停用';
 return `<div class="row">${Object.entries(available).map(([id,n])=>modelCheck(model(id),n,arr.includes(id))).join('')}</div>`
};
const selected=a=>Object.keys(a).filter(k=>k.startsWith('allow_')&&a[k]).map(k=>k.slice(6));
function sources(items){return items.map(r=>`<div class="card"><b>${link(r.url,r.title)}</b><p translate="no">${e(r.text)}</p><small>${e(r.source)} · ${e(r.retrieved)}</small>${r.match?`<hr><p translate="no">${e(r.match)}</p><small>条件线索　${e(r.conditions||'摘要未列明')}<br>时间线索　${e(r.deadline||'摘要未列明')}<br>申请前请查阅原文和最新通知。</small>`:''}</div>`).join('')}
const table=(cols,rows)=>`<div class="scroll"><table><thead><tr>${cols.map(c=>`<th>${e(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const listItem=(r)=>{
 let expired=r.expires&&r.expires<new Date().toLocaleDateString('sv-SE'), conflict=['doc','memory'].includes(r.kind)&&records(r.kind).some(x=>x.title===r.title&&x.id!==r.id&&x.text!==r.text);
 return `<div class="item"><div class="row"><b translate="no">${e(r.title)}</b>${expired?badge('已过期','warn'):''}${conflict?badge('同名内容不同，请复核','warn'):''}${r.kind==='schedule'?badge(r.enabled?'已启用':'已停用',r.enabled?'green':''):''}<div class="space"></div>
 ${r.kind==='project'?btn('use','切换项目','folder-open','',r.id):''}${r.kind==='flow'?btn('load','打开','play','',r.id):btn('edit','查看与编辑','pencil','bare',r.id)}${btn('delete','','trash-2','bare',r.id,'删除')}</div><p translate="no">${e((r.text||r.path||r.next||'').slice(0,220))}</p><small>${e([r.category,r.source,r.date,r.models?.map(x=>model(x).name).join('、')||(['doc','memory'].includes(r.kind)?'仅本地':''),r.expires?'有效至 '+r.expires:'',r.updated?.slice(0,10)].filter(Boolean).join(' · '))}</small></div>`
}
function panels(){
 let st=S.stats,rows=records(page),name=category[page],html='',actions='';
 if(page==='home')return welcome();
 if(page==='history'||page==='favorites')return renderLibrary(page==='favorites');
 if(['list','jobs'].includes(page))return activityPanel();
 if(page==='flow')return drawFlow();
 if(page==='cost'){
  let summary=table(['模型','月调用','输入','缓存','输出','平均响应','API 费用'],(st.by_model||[]).map(r=>[
    e(model(r.model_id).name+' / '+r.model),r.calls,r.input_tokens??'—',r.cached_tokens??'—',r.output_tokens??'—',(r.avg_ms??'—')+' ms',money(r.cost)+(r.pending?' + 待核 '+money(r.pending):'')]));
  layout(title('成本中心','API 金额含估算和待核对占用。订阅费单列。',btn('budget','预算设置','settings-2'))+
   `<div class="cols">${[['今日占用',st.today],['本月占用',st.month],['预留及待核对',st.pending],['每月订阅',st.subscription]].map(([t,n])=>`<div class="item"><small>${t}</small><div class="large">${money(n)}</div></div>`).join('')}</div><br>`+
   summary+'<br><h3>调用明细</h3>'+table(['时间','模型 / 任务','输入','缓存','输出','耗时','费用 / 状态'],st.rows.map(r=>[e(r.created.replace('T',' ')),e(model(r.model_id).name)+'<br><small>'+e(r.task_id)+'</small>',r.input_tokens??'—',r.cached_tokens??'—',r.output_tokens??'—',(r.elapsed_ms??'—')+' ms',e(({subscription:'订阅 · 金额未知',pending:'待核 '+money(r.reserved),mock:'模拟',estimated:'估算 '+money(r.cost),reserved:'预留 '+money(r.reserved),failed:'失败 · '+money(r.cost)})[r.status]||money(r.cost))+(r.status==='pending'?btn('reconcile','核销','','',r.id):'')+`<br><small>${e(r.error)}</small>`])));
  right.innerHTML=budget()+box('统计范围',`<p>近 300 次调用及所有待核记录。本月 ${st.count} 次调用，已记录 ${st.tokens} Token。</p><p>供应商最终账单可能因缓存、分档、汇率或其他应用的调用而不同。请同时设置供应商侧额度限制。</p>`,'info');return
 }
 if(page==='log'){layout(title('系统日志','最近 250 条操作，不写入请求正文及用户密钥。')+table(['时间','操作','关联编号'],S.audit.map(r=>[e(r.stamp),e(r.action),e(r.ref)])));return}
 if(page==='settings')return settingsHub();
 if(['doc','memory'].includes(page)){
  actions=btn('upload','导入文件','paperclip')+btn('import','导入 JSON','upload')+btn('dump','导出','download');
  html=`<input id="filter" placeholder="搜索标题、来源或正文">`;
  right.innerHTML=box('共享规则','<p>新建记录默认仅本机可见。编辑时按模型逐个授权，讨论时还需勾选引用。</p><p>更换接口地址或模型前请复核授权。删除原资料不会自动清除已生成的历史发言。</p>','shield-check')+budget()
 }
 if(page==='project'&&model('mock').enabled)actions=btn('demo','创建练习项目','flask-conical');
 if(page==='growth'){actions=btn('search','发现机会','telescope');html=growth(7)+growth(30)+performancePanel()+adviser()}
 if(page==='decision')html=`<h3>回访时对照当初的预期，记录实际结果与修正依据。</h3>`;
 if(page==='schedule')html=`<small>计划仅在服务运行期间触发。任务默认关闭，启用即允许按周期在后台运行。下次打开时逾期任务最多补一次。</small>`;
 layout(title(name+(page==='project'?'中心':''),'',actions+btn('createRec',page==='project'?'新建项目':'新增','plus','primary',page))+`<div class="stack">${html}<div class="stack" id="results">${rows.map(listItem).join('')||empty('尚无'+name)}</div></div>`);
 if($('#filter'))$('#filter').oninput=ev=>{$('#results').innerHTML=rows.filter(r=>(r.title+r.text+r.source).toLowerCase().includes(ev.target.value.toLowerCase())).map(listItem).join('');polish()}
}
function growth(days){
 let now=new Date(),cut=new Date();cut.setDate(cut.getDate()-days+1);
 let data=records('growth').filter(r=>r.date>=cut.toLocaleDateString('sv-SE')&&r.date<=now.toLocaleDateString('sv-SE'));
 let grouped={};for(let r of data){let g=grouped[r.category]??={hours:0,n:0,done:0};g.n++;g.done+=+r.done;g.hours+=Number(r.hours)}
 return `<div class="card"><h3>近 ${days} 天${days===7?'复盘':'成长分析'}</h3>${data.length?table(['方向','投入时长','完成 / 记录'],Object.entries(grouped).map(([k,x])=>[e(k),x.hours+' h',x.done+' / '+x.n]))+`<p>能力与产出　${e(data.filter(r=>r.done).map(r=>r.text).join('；')||'未记录')}</p><p>未完成　${e(data.filter(r=>!r.done).map(r=>r.title).join('、')||'无')}</p><p>偏差与问题　${e(data.map(r=>r.problem).filter(Boolean).join('；')||'未记录')}</p><p>下一步　${e(data.map(r=>r.next).filter(Boolean).join('；')||'未记录')}</p>`:'<p class="muted">没有记录，暂不评价能力变化。</p>'}</div>`
}
function performancePanel(){
 let groups=new Map();
 for(let r of records('rating')){
 let g=groups.get(r.title)||{count:0,total:0,wrong:0,votes:0,cited:0,valid:0,accepted:0,passed:0,tests:0};
 g.count++;for(let k of ['total','wrong','cited','valid','votes'])g[k]+=+r[k];g.accepted+=+r.accepted;g.passed+=+(r.tests==='pass');g.tests+=+(r.tests!=='na');groups.set(r.title,g)
 }
 return `<div class="card"><h3>人工复核与对照</h3>${groups.size?table(['模型 / 策略组','评价','事实错误','引用有效','采纳','测试通过'],Array.from(groups,([k,g])=>[e(k),(g.votes/g.count).toFixed(1),g.wrong+' / '+g.total,g.valid+' / '+g.cited,g.accepted+' / '+g.count,g.passed+' / '+g.tests])):'<small>在已完成任务上选择「评价」后汇总。采纳与正确率分别统计。</small>'}${Array.from(groups,([k,g])=>g.total>=3&&g.wrong/g.total>.2?`<p class="gold">${e(k)} 的已核查事实有较多错误，建议增加独立复核并做对照测试。</p>`:'').join('')}</div>`
}
const engines={web:'网页检索 · DuckDuckGo',paper:'学术论文 · Crossref',github:'开源项目 · GitHub',wiki:'百科 · Wikipedia'};
function recordEditor(kind,r={},seed={}){
 let x={...r,...seed},t=category[kind],form=field('title',kind==='schedule'?'会议主题或检索词':'名称',x.title,'text','required maxlength=400');
 if(kind==='project'){
  const models=S.models.filter(m=>m.enabled||x.models?.includes(m.id));
  form+=field('path','已授权的本地项目绝对路径',x.path,'text','required')+
   box('项目权限',check('read','允许读取指定源码',x.read)+check('execute','允许运行经确认的受限测试',x.execute)+check('write','允许逐次确认后写回（默认关闭）',x.write),'shield-check')+
   box('可接收选中源码的模型',models.map(m=>modelCheck(m,modelTitle(m),x.models?.includes(m.id))).join('')||'<small>未接入任何AI</small>','panels-top-left')+
   check('confirmed','本人确认以上路径和权限')
 }
 if(['memory','doc'].includes(kind))form+=field('text','内容',x.text,'area','required rows="6"')+field('source','来源或网址',x.source)+`<div class="cols">${field('category','自定义分类',x.category)}${field('expires','有效期至',x.expires,'date')}</div><small>允许接收的模型，不勾选则仅本地保存</small>`+modelsForm(x.models,true);
 if(kind==='growth')form+=`<div class="cols">${field('category','方向（技术、英语、项目等）',x.category||'技术能力')}${field('date','日期',x.date||new Date().toLocaleDateString('sv-SE'),'date','required')}${field('hours','投入小时',x.hours||0,'number','min=0 step=.1')}</div>`+check('done','已完成',x.done)+field('text','实际成果或能力变化',x.text,'area')+field('problem','存在问题及目标偏差',x.problem)+field('next','下一步行动',x.next);
 if(kind==='decision')form+=Object.entries({text:'当时背景与证据',prediction:'当时预测',advice:'模型建议',action:'最终决定',expect:'预期结果',date:'验证日期',outcome:'实际结果',reason:'成功或失败原因',revision:'需要修正的依据'}).map(([k,t])=>field(k,t,x[k],k==='date'?'date':'area')).join('');
 if(kind==='schedule'){
 let sp=x.spec||{};
 form+=field('job_kind','任务类型',x.job_kind,{debate:'发展讨论会议',search:'机会检索'})+`<div class="cols">${field('period','频率',x.period||'weekly',{weekly:'每周',monthly:'每月',once:'仅一次'})}${field('next','下次时间（本机）',x.next,'datetime-local','required')}</div>`+field('engine','检索来源',sp.engine,engines)+`<small>会议模型（只选择一个时用同模型两种角色）</small>`+modelsForm(sp.seats?.map(x=>x.model)||[],true)+field('budget','单次预算上限（元）',sp.budget??1,'number','min="0" step=".01" required')+check('enabled','启用计划并允许后台运行',x.enabled)+check('confirmed','明确授权定期向所选模型或检索服务发送主题')
 }
 modal((x.id?'编辑':kind==='project'?'新建':'新增')+t,form,async a=>{
  const editor=dlg.querySelector('form');
  let data={kind,project_id:project,...x,...a};if(!data.id)delete data.id;
  if(['memory','doc','project'].includes(kind))data.models=selected(a);
  if(kind==='project'){
    data.name=a.title.trim();
    if(!data.id)data.project_id='local'
  }
  if(kind==='schedule'){
    let ids=selected(a);if(ids.length===1)ids.push(ids[0]);
    if(a.job_kind==='debate'&&!ids.length)throw Error('至少选择一个模型');
    data.spec={question:a.title,network:a.job_kind==='search',engine:a.engine,budget:a.budget,seats:ids.map((model,i)=>({model,id:String.fromCharCode(65+i),role:preset[i],blind:i%2===1})),rounds:2,anonymous:true};
    if(a.enabled&&a.job_kind==='debate'&&!confirmPay(data.spec,ids))return false
  }
  let saved=await api('save',data);await reload(true);
  if(kind==='project'){
    if(!editor.isConnected)return false;
    if(!data.id){
      switchProject(saved.id,page==='project'?'project':undefined);
      toast('已创建并切换到「'+saved.name+'」');return
    }
  }
  if(page==='new'&&['memory','doc'].includes(kind))discussionDraft().memory_ids.push(saved.id);
  paint();toast('已保存到本地')
 },'保存')
}
function pickFile(cb,accept){
 const input=document.createElement('input');input.type='file';input.accept=accept;
 input.onchange=async()=>{try{const file=input.files[0];if(!file)return;if(file.size>8000000)throw Error('文件超过 8 MB');await cb(file)}catch(err){toast(err.message)}};input.click()
}
const nodeTypes={input:'用户输入',role:'角色',model:'模型',parallel:'并行分析',debate:'辩论',condition:'条件判断',search:'联网检索',code:'代码执行',confirm:'人工确认',summary:'结果汇总',output:'输出'};
let flow,sourceId='',nodeStates={};
// The history is local to this tab and project. Only nodes and edges go on the
// edit stack. A save updates the shared document identity, including older edits.
const flowProjects=new Map();
let flowSession;
function flowGraph(data=flow){return JSON.stringify({nodes:data.nodes,edges:data.edges})}
function flowDocument(data){
 const {nodes,edges,...meta}=data;
 return {meta,baseline:flowGraph(data)}
}
function flowChanged(){return flowGraph()!==flowSession.doc.baseline}
function flowSnapshot(){
 const {doc,x,y}=flowSession;
 return {doc,x,y,graph:flowGraph(),states:nodeStates}
}
function openFlow(data,states={},keepHistory=false){
 flow=data;nodeStates=states;sourceId='';flowProject=project;
 if(!keepHistory)flowSession={undo:[],redo:[]};
 Object.assign(flowSession,{doc:flowDocument(data),x:0,y:0,expanded:false,kind:'model'})
}
function synchronizeFlowTools(){
 const changed=flowChanged(),label=$('#flow-state');
 label.dataset.changed=String(changed);
 label.textContent=changed?'已修改':flow.id?'已保存':'尚未保存';
 for(const direction of ['undo','redo']){
  const control=$('[data-a="'+direction+'Flow"]');
  control.disabled=!flowSession[direction].length;
  control.dataset.disabled=String(control.disabled)
 }
}
function rememberFlow(previous,keepStates=false){
 if(previous.doc===flowSession.doc&&previous.graph===flowGraph())return false;
 if(!keepStates){nodeStates={};sourceId=''}
 flowSession.undo.push(previous);
 if(flowSession.undo.length>40)flowSession.undo.shift();
 flowSession.redo.length=0;
 return true
}
function restoreFlow(direction){
 const entry=flowSession[direction].pop();
 if(!entry)return;
 flowSession[direction==='undo'?'redo':'undo'].push(flowSnapshot());
 Object.assign(flowSession,{doc:entry.doc,x:entry.x,y:entry.y});
 flow={...entry.doc.meta,...JSON.parse(entry.graph)};
 nodeStates=entry.states;sourceId='';
 paint()
}
document.addEventListener('keydown',ev=>{
 if(page!=='flow'||current||dlg.open||!$('#canvas')||ev.defaultPrevented||ev.isComposing||
    ev.target.isContentEditable||ev.target.closest?.('input,textarea,select,[role=textbox]'))return;
 if(ev.key==='Escape'&&sourceId){
  ev.preventDefault();sourceId='';paint()
 }else if((ev.ctrlKey||ev.metaKey)&&!ev.altKey&&ev.key.toLowerCase()==='z'){
  ev.preventDefault();restoreFlow(ev.shiftKey?'redo':'undo')
 }
});
function freshDuel(){
 const ids=availableModels().filter(m=>m.id!=='mock').map(m=>m.id);
 const first=ids[0]||availableModels()[0]?.id||'';
 const models=[first,ids[1]||first];
 return {models,sides:['pro','con'],rounds:1}
}
function defaultFlow(){
 const pair=freshDuel().models,chosen=pair[0];
 const types=['input','parallel','debate','confirm','summary','output'];
 const nodes=types.map((type,i)=>({
  id:'N'+(i+1),type,model:chosen,models:[...pair],...(type==='debate'?freshDuel():{}),
  text:['','提出可行方案','根据上游方案讨论可行性','是否继续汇总？','列出共识与争议',''][i],
  x:[25,250,475,475,250,25][i],y:i<3?65:290
 }));
 return {title:'讨论与汇总工作流',question:'',nodes,edges:[1,2,3,4,5].map(i=>({from:'N'+i,to:'N'+(i+1)}))}
}
// Called by the page router only on initial entry or a project change.
function resetFlow(){
 if(flowSession&&flowProject===project)return;
 const live=new Set(['local',...records('project').map(p=>p.id)]);
 for(const id of flowProjects.keys())if(!live.has(id))flowProjects.delete(id);
 if(flowSession&&live.has(flowProject))flowProjects.set(flowProject,{flow,flowSession,nodeStates});
 const cached=flowProjects.get(project);
 if(!cached)return openFlow(defaultFlow());
 ({flow,flowSession,nodeStates}=cached);
 flowProjects.delete(project);sourceId='';flowProject=project
}
function startDuelFlow(){
 const {pro,con}=groups(),models=debateMembers();
 if(!pro.length||!con.length||models.length>8)throw Error('请选择至少一名正方和一名反方');
 models.forEach(selectedModel);
 resetFlow();
 if(flowChanged()&&!askUser('用所选正反方新建辩论工作流？当前画布未保存的修改将丢失。'))return;
 const sides=models.map((_,i)=>i<pro.length?'pro':'con');
 openFlow({title:'辩论工作流',question:'',nodes:[
  {id:'N1',type:'input',text:'',x:25,y:65},
  {id:'N2',type:'debate',text:'',models,sides,rounds:1,x:250,y:65},
  {id:'N3',type:'output',text:'',x:475,y:65}
 ],edges:[{from:'N1',to:'N2'},{from:'N2',to:'N3'}]});
 flowSession.doc.recover=true;
 go('flow')
}
function flowKind(n){
 return n.type==='debate'&&!Array.isArray(n.sides)?'交叉评审':nodeTypes[n.type]
}
function flowModels(n){
 const multiple=n.type==='parallel'||n.type==='debate';
 if(!multiple&&n.type!=='model'&&n.type!=='summary')return '';
 // The position is a seat, not a unique configuration. Keep repeated IDs in order.
 const ids=multiple?(Array.isArray(n.models)?n.models.slice():[]):[n.model];
 if(!ids.some(Boolean))return '<div class="node-models"><small class="node-pending">请选择模型</small></div>';
 if(multiple&&ids.length===1)ids.push('');
 return '<div class="node-models">'+ids.map((id,i)=>{
   const m=id&&model(id);
   const side=n.type==='debate'&&n.sides?.[i],sideLabel=side==='pro'?'正方':side==='con'?'反方':'';
   const seat=sideLabel?`<span class="node-side">${sideLabel}</span>`:multiple?`<span class="node-seat">${i+1}</span>`:'';
   const start=`<div class="node-model"${sideLabel?' data-side="'+side+'"':''}>${seat}`;
   if(!m?.id)return `${start}<small class="node-pending">${id?'未就绪':'请选择模型'}</small></div>`;
   const unavailable=!m.ready||!allowedModel(m);
   return `${start}${modelMark(m)}
    <span class="node-name" translate="no" title="${e(modelTitle(m))}">${e(m.name)}</span>
    ${unavailable?'<small class="node-pending">未就绪</small>':''}</div>`
 }).join('')+'</div>'
}
function flowNode(n){
 const text=e(n.text||'');
 return `<div class="node ${n.id===sourceId?'selected':''}" data-n="${e(n.id)}">
  <div class="node-heading"><b>${e(flowKind(n))}</b>${n.type==='debate'&&n.sides?'<span class="node-rounds">'+e(n.rounds||1)+' 轮</span>':''}<small translate="no">${e(n.id)}</small></div>
  ${text?`<small class="node-prompt" translate="no" title="${text}">${text}</small>`:''}
  ${flowModels(n)}
  <div class="node-tools">${btn('wire','','cable','bare',n.id,'连线')}${btn('node','','pencil','bare',n.id,'编辑')}${btn('drop','','x','bare',n.id,'删除')}<span class="dot ${e(nodeStates[n.id]?.status||'')}"></span></div>
 </div>`
}
function wires(){
 // Nodes vary in height with the number of seats. Attach at the actual edges
 // and keep a straight wire when two nodes overlap on the perpendicular axis.
 const nodes=new Map($$('#board .node').map(el=>{
   const x=el.offsetLeft,y=el.offsetTop,w=el.offsetWidth,h=el.offsetHeight;
   return [el.dataset.n,{left:x,top:y,right:x+w,bottom:y+h,cx:x+w/2,cy:y+h/2}]
 }));
 const curves=flow.edges.map(edge=>{
  const a=nodes.get(edge.from),b=nodes.get(edge.to);
  if(!a||!b||a===b)return '';
  const left=Math.max(a.left,b.left),right=Math.min(a.right,b.right);
  const top=Math.max(a.top,b.top),bottom=Math.min(a.bottom,b.bottom);
  let x=a.cx,y=a.cy,u=b.cx,v=b.cy;
  if(left-right>top-bottom){
    x=a.cx<b.cx?a.right:a.left;u=a.cx<b.cx?b.left-2:b.right+2;
    if(bottom-top>=24)y=v=(top+bottom)/2
  }else{
    y=a.cy<b.cy?a.bottom:a.top;v=a.cy<b.cy?b.top-2:b.bottom+2;
    if(right-left>=24)x=u=(left+right)/2
  }
  return `<path d="M${x},${y} L${u},${v}" fill="none" stroke="#42867c" stroke-width="2" marker-end="url(#arrow)"/>`
 }).join('');
 $('#board>svg').innerHTML=`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#267667"/></marker></defs>${curves}`
}
function placeFlowNode(el,x,y){
 const board=el.parentElement;
 el.style.left=Math.max(0,Math.min(Math.round(x)||0,board.clientWidth-el.offsetWidth))+'px';
 el.style.top=Math.max(0,Math.min(Math.round(y)||0,board.clientHeight-el.offsetHeight))+'px'
}
function nextFlowPosition(){
 const canvas=$('#canvas'),board=$('#board'),nodes=$$('#board .node');
 const w=nodes[0]?.offsetWidth||192,h=nodes[0]?.offsetHeight||148;
 const sx=canvas.scrollLeft,sy=canvas.scrollTop;
 let best={x:sx+25,y:sy+65},distance=Infinity;
 // Prefer an empty cell of the starter grid within the current viewport.
 for(let y=65;y+h<=board.clientHeight;y+=225)for(let x=25;x+w<=board.clientWidth;x+=225){
  if(nodes.some(el=>x<el.offsetLeft+el.offsetWidth+10&&x+w+10>el.offsetLeft&&
    y<el.offsetTop+el.offsetHeight+10&&y+h+10>el.offsetTop))continue;
  const d=Math.max(0,sx-x,x+w-sx-canvas.clientWidth)+Math.max(0,sy-y,y+h-sy-canvas.clientHeight);
  if(d<distance){best={x,y};distance=d}
 }
 return best
}
function drawFlow(){
 const session=flowSession;
 const actions='<small id="flow-state" role="status"></small>'+btn('resetFlow','重置','rotate-ccw','bare','','重置工作流')+btn('saveFlow','保存','save')+btn('runFlow','运行','play','primary');
 const hint=sourceId?`<span class="flow-linking"><small>选择目标节点的连线按钮</small>${btn('cancelWire','取消连线','x','bare','','Esc')}</span>`:'<small>拖动节点，依次点击两个节点的连线按钮</small>';
 layout(title('工作流',flow.title,actions)+
 `<div class="stack flow-editor"><div class="row flow-bar"><select id="nt">${opts(nodeTypes,session.kind)}</select>${btn('addNode','添加节点','plus')}
 <div class="flow-history">${btn('undoFlow','撤销','undo-2','bare','','Ctrl+Z')}${btn('redoFlow','重做','redo-2','bare','','Ctrl+Shift+Z')}</div>${hint}</div>
 <div id="canvas"><div id="board"><svg width="2200" height="1600" aria-hidden="true"></svg>${flow.nodes.map(flowNode).join('')}</div></div>
 <details ${session.expanded?'open':''}><summary>管理连线 · ${flow.edges.length} 条</summary>${flow.edges.map((a,i)=>`<div class="row">${e(a.from)} → ${e(a.to)} ${e(a.when)} ${btn('unwire','移除','','bare',i)}</div>`).join('')}</details></div>`);
 const canvas=$('#canvas');
 synchronizeFlowTools();
 $('#nt').onchange=ev=>session.kind=ev.target.value;
 $('#canvas+details').ontoggle=ev=>{if(ev.target.isConnected)session.expanded=ev.target.open};
 canvas.onscroll=()=>{if(canvas.isConnected){session.x=canvas.scrollLeft;session.y=canvas.scrollTop}};
 canvas.onclick=ev=>{if(sourceId&&!ev.target.closest('.node')){sourceId='';paint()}};
 $$('#board .node').forEach((el,i)=>{
  const n=flow.nodes[i];
  placeFlowNode(el,n.x,n.y);
  el.onpointerdown=ev=>{
   if(!ev.isPrimary||ev.button!==0||ev.target.closest('button'))return;
   el.setPointerCapture(ev.pointerId);
   const startX=el.offsetLeft,startY=el.offsetTop;
   const x=ev.clientX+canvas.scrollLeft-startX,y=ev.clientY+canvas.scrollTop-startY;
   el.onpointermove=move=>{
    if(move.pointerId!==ev.pointerId)return;
    placeFlowNode(el,move.clientX+canvas.scrollLeft-x,move.clientY+canvas.scrollTop-y);
    wires()
   };
   el.onpointerup=el.onlostpointercapture=end=>{
    if(end.pointerId!==ev.pointerId)return;
    el.onpointerup=el.onlostpointercapture=el.onpointermove=null;
    if(!el.isConnected)return;
    if(end.type!=='pointerup'){placeFlowNode(el,startX,startY);wires();return}
    if(startX===el.offsetLeft&&startY===el.offsetTop)return;
    const before=flowSnapshot();
    n.x=el.offsetLeft;n.y=el.offsetTop;
    rememberFlow(before,true);synchronizeFlowTools()
   }
  }
 });
 canvas.scrollTo(session.x,session.y);wires();
 right.innerHTML=box('已保存的工作流',records('flow').map(listItem).join('')||'<small>保存后可重复运行</small>','folder')+box('节点状态',flow.nodes.map(n=>`<p>${stateTag(nodeStates[n.id]?.status||'未运行')} ${e(n.id)} · <span>${e(flowKind(n))}</span></p>`).join(''),'activity')
}
function nodeEdit(n,adding=false){
 const owner=flow;
 function commit(settings){
   if(flow!==owner||flowProject!==project)return;
   const before=flowSnapshot();
   const card=$$('#board .node').find(el=>el.dataset.n===n.id),oldHeight=card?.offsetHeight||0,width=card?.offsetWidth||192;
   Object.assign(n,settings);
   if(adding)flow.nodes.push(n);
   if(!rememberFlow(before))return;
   paint();
   if(adding){
    $('#board .node:last-child').scrollIntoView({block:'nearest',inline:'nearest'});
    return
   }
   // Keep the next node clear when the debate gains extra seats.
   if(n.type!=='debate'||!n.sides)return;
   const height=$$('#board .node').find(el=>el.dataset.n===n.id)?.offsetHeight||0;
   if(height<=oldHeight||!oldHeight)return;
   const below=flow.nodes.filter(m=>m!==n&&m.y>=n.y+oldHeight&&Math.abs(m.x-n.x)<width);
   const overlap=n.y+height+20-Math.min(...below.map(m=>m.y));
   if(overlap>0){
    below.forEach(m=>m.y+=overlap);
    paint()
   }
 }
 if(n.type==='debate'&&Array.isArray(n.sides))return editDuelNode(n,commit);
 const multi=['parallel','debate'].includes(n.type);
 const label=({condition:'上游文本需要包含的关键词',code:'受限 Python 源码与测试文件，英文逗号分隔',search:'仅发送此检索词',role:'角色说明'})[n.type]||'节点指令';
 const choices=modelOptions();
 const select=multi?Array.from({length:5},(_,i)=>modelField('m'+i,'席位 '+(i+1),n.models?.[i]||'',{'':'不参与',...choices})).join(''):
   ['model','summary'].includes(n.type)?modelField('model','模型',n.model||'',{'':'请选择模型',...choices}):'';
 modal(nodeTypes[n.type],field('text',label,n.text,'area')+select,a=>{
  const settings={text:a.text};
  if(multi)settings.models=[a.m0,a.m1,a.m2,a.m3,a.m4].filter(Boolean);
  if(Object.hasOwn(a,'model'))settings.model=a.model;
  commit(settings)
 })
}
function ratingPicker(t,ids){
 if(!ids.length)return field('who','评估对象','工作流',{'工作流':'工作流'});
 if(!concealed(t)){
  return modelField('who','评估对象',ids[0],Object.fromEntries(ids.map(id=>[id,modelTitle(model(id))])))
 }
 // A rating is per model even if the same model spoke from multiple seats.
 // Use opaque indexes in the form, and recover the original ID only on submission.
 const seats=[...(t.spec.seats||[]),...(t.state.seats||[])];
 for(const row of t.state.history||[]){
  if(row.seat&&row.model)seats.push({id:row.seat,model:row.model})
 }
 const choices=ids.map((id,i)=>{
  const tags=[...new Set(seats.filter(x=>x.model===id).map(x=>x.id))].sort();
  return '席位 '+(tags.join(' / ')||String(i+1))
 });
 return field('who','评估对象',0,choices)
}
async function panelAction(a,v,seed=null){
 let r=rec(v),n=flow?.nodes.find(n=>n.id===v);
 switch(a){
 case 'compareRuns':return comparePanel();
 case 'duplicate':{
   if(hasDiscussionContent(draft)&&!askUser('替换当前未提交的讨论草稿？'))return;
   const owner=project,t=await api('task',{id:v});
   if(owner!==project)return;
   initialize();
   const mode=t.kind==='meeting'?t.spec.mode:t.spec.mode==='versus'?'duel':'chat';
   for(const name of ['question','quality','budget','timeout','tokens','facts','goal','time_limit','hypotheses','resources','reasons','position','memory_ids','background']){
     if(t.spec[name]!=null)draft[name]=t.spec[name]
   }
   draft.mode=mode;
   if(t.kind==='meeting'){draft.speeches=t.spec.speeches;draft.rounds=t.spec.rounds;customSpeechLimit.add(draft)}
   draft.seats=t.spec.seats.map((s,i)=>({...s,side:s.side||(i%2?'con':'pro')}));
   return go('new')
 }
 case 'localStart':case 'localStop':{
  let start=a==='localStart';
  if(start&&!askUser('启动本机千问约需 2–3 GB 可用内存。本地千问只监听本机端口，已有远程接口和密钥会保留。确认启动？'))return;
  toast(start?'正在校验文件并加载本地模型…':'正在关闭本地模型…');
  let msg=await api('local-model',{action:start?'start':'stop',confirmed:true});
  await reload(true);if(!activeTeam&&!hasDiscussionContent(draft))initialize();shelf='all';if(dlg.open)closeDialog();paint();toast(msg);return
 }
 case 'createRec':return recordEditor(v);
 case 'edit':return recordEditor(r.kind,r);
 case 'use':return switchProject(r.id,'home');
 case 'roles':return modal('自定义角色',field('title','角色名称或描述','','text','required')+records('role').map(x=>`<div class="row">${e(x.title)}${btn('dropRole','删除','trash-2','bare',x.id)}</div>`).join(''),async x=>{await api('save',{kind:'role',project_id:project,...x});await reload(true);paint()},'添加');
 case 'dropRole':await api('delete',{id:v});await reload(true);closeDialog();paint();return;
 case 'demo':{
  if(!model('mock').enabled)throw Error('请到「模型使用」的「接入选项」中恢复离线演练。');
  let p=await api('demo');await reload(true);switchProject(p.id,'project');return panelAction('engineer')
 }
 case 'engineer':{
  const p=projectObj();
  if(!p.execute||!p.read||!availableModels().length){
   const config=project==='local'?btn('quickProject','新建项目','folder-plus','primary'):btn('edit','编辑项目','pencil','primary',project);
   return modal('新建工程任务','<p>工程任务需要项目授权。请检查源码读取、受限测试和可用模型，写回权限可以保持关闭。</p>'+
    '<div class="row">'+config+btn('jump','管理项目','folder-kanban','','project')+(disconnected()?btn('jump','模型使用','panels-top-left','','use'):'')+'</div>')
  }
  return modal('新建工程任务',`<small>${e(p.path)} · 选定源码将发送给以下模型</small>`+field('question','工程目标',seed?.question??'修复加法函数，使原有测试通过','area','required maxlength=24000')+field('files','相对路径（每行一个）',seed?'':'calc.py\ntest_calc.py','area','required')+modelsForm(seed?.models??[p.models.includes('codex')?'codex':'mock'])+field('priority','优先级',5,{1:'普通',5:'优先',9:'最高'})+field('depends','前置任务','',{'':'无',...Object.fromEntries(S.jobs.filter(j=>j.project===project).map(j=>[j.id,j.question.slice(0,40)]))})+common(seed||{}),async x=>{
   x.models=selected(x);x.files=x.files.trim().split(/\s*\n\s*/);
   if(!x.models.length||x.models.length>5)throw Error('请选择 1 到 5 个模型');
   if(!(x.models.length===1&&x.models[0]==='mock')&&(!x.models.includes('codex')||x.models.includes('mock')))throw Error('工程执行需 Codex，禁止混用模拟和真实模型');
   if(!confirmPay(x,x.models))return false;await launch('engineering',x)
  },'创建任务')
 }
 case 'rollback':return launch('rollback',{question:'回滚 '+current,project_id:T.spec.project_id,original_id:current});
 case 'configure':return configure(v);
 case 'probe':{
  let x={model:v,project_id:allowedModel(model(v))?project:'local',question:'请只回复：连接成功。',tokens:['zhipu','minimax','kimi','stepfun'].includes(model(v).type)?1024:128,budget:.5};if(confirmPay(x,[v]))await launch('probe',x);return
 }
 case 'backup':return toast('已备份到所选目录 · '+await api('backup'));
 case 'export':return download('AI-Nexus-本地记录.json',await api('export'));
 case 'dump':return download(page+'.json',records(page));
 case 'import':return pickFile(async f=>{
  let items=JSON.parse(await f.text());if(!Array.isArray(items))throw Error('请选择资料或记忆列表');
  for(let r of items)await api('save',{kind:page,title:r.title,text:r.text,source:r.source,expires:r.expires,category:r.category,project_id:project,models:[]});
  await reload(true);paint();toast('已导入，仅本机可见')
 },'.json');
 case 'upload':return pickFile(async file=>{
  let buf=new Uint8Array(await file.arrayBuffer()),raw='';for(let i=0;i<buf.length;i+=8192)raw+=String.fromCharCode(...buf.subarray(i,i+8192));
  let text=await api('extract',{data:btoa(raw),name:file.name});recordEditor(page==='memory'?'memory':'doc',{}, {title:file.name,text,source:file.name})
 },'.txt,.md,.html,.htm,.pdf,.docx,.csv');
 case 'archive':return recordEditor('decision',{}, {title:T.question.slice(0,120),text:T.spec.facts,advice:T.state.report,action:T.state.decision,task_id:T.id});
 case 'rate':{
  const t=await api('task',{id:v}),ids=[...new Set(t.usage.map(x=>x.model_id))];
  const hidden=ids.length&&concealed(t);
  return modal('人工复核',ratingPicker(t,ids)+field('group','对照组或策略名称',t.spec.mode||t.kind)+`<div class="cols">${[['votes','用户评分（1 至 5）'],['total','核查事实数'],['wrong','其中错误数'],['cited','核查引用数'],['valid','其中可靠数']].map(([k,t])=>field(k,t,k==='votes'?3:0,'number',k==='votes'?'min=1 max=5 required':'min=0 required')).join('')}${field('tests','测试结果','na',{na:'未测试',pass:'通过',fail:'失败'})}</div>`+check('accepted','实际采纳'),async x=>{
   if(+x.wrong>+x.total||+x.valid>+x.cited)throw Error('核查计数不一致');
   if(hidden)x.who=ids[Number(x.who)];
   let old=records('rating').find(y=>y.task_id===v&&y.who===x.who);
   await api('save',{...x,id:old?.id,title:x.who+' / '+x.group,task_id:v,kind:'rating',project_id:project});await reload(true);toast('已计入成长分析')
  })
 }
 case 'budget':return modal('费用管理',field('monthly_limit','每月 API 上限（元）',S.stats.monthly_limit,'number','min=0 step=0.01 required')+field('subscription','已有订阅每月费用（元）',S.stats.subscription,'number','min=0 step=0.01 required'),async x=>{await api('settings',x);await reload();paint()});
 case 'reconcile':return modal('按供应商最终账单核销',field('cost','实际费用（元）','','number','min=0 step=any required'),async x=>{await api('reconcile',{id:v,cost:x.cost});await reload();paint()});
 case 'search':case 'verify':{
  let results=[];
  modal('证据核查',`<small>仅发送下面填写的检索词。结果属于线索，请打开原始来源核对。</small>${field('engine','方式','paper',{...engines,calc:'本地计算或统计（数字用逗号分隔）'})}${field('query','检索词或表达式','','text','required')}<div id="evidence" class="stack"></div>`,async x=>{
   if(x.engine==='calc')results=[{title:'本地计算',source:'算术与统计',text:x.query+' = '+await api('calculate',{text:x.query}),retrieved:new Date().toLocaleString()}];
   else{
    let id=await api('create',{kind:'search',spec:{project_id:project,network:true,engine:x.engine,question:x.query}});
    for(let i=0;i<65;i++){await new Promise(resolve=>setTimeout(resolve,500));let t=await api('task',{id});if(t.status==='completed'){results=t.result.items;break}if(t.status==='failed')throw Error(t.error)}
   }
   if(!$('#evidence'))return false;
   $('#evidence').innerHTML=results.map((r,i)=>sources([r])+(current&&T.kind==='debate'?btn('cite','填入发言','quote','',i):'')).join('')||empty('暂无返回，请到执行任务查看');dlg.results=results;polish();return false
  },'开始核查');return
 }
 case 'cite':{let x=dlg.results[v];$('#reply').value=[x.title,x.text,x.url,x.retrieved].join(' ');$('#interaction').value='evidence';closeDialog();return}
 case 'duelFlow':return startDuelFlow();
 case 'undoFlow':return restoreFlow('undo');
 case 'redoFlow':return restoreFlow('redo');
 case 'cancelWire':sourceId='';break;
 case 'resetFlow':{
  if(!askUser('恢复初始工作流？可以撤销此操作，已保存的工作流不会改变。'))return;
  const initial=defaultFlow(),before=flowSnapshot();
  if(flow.id||flow.title!==initial.title||flow.question!==initial.question||before.graph!==flowGraph(initial)||Object.keys(nodeStates).length){
   openFlow(initial,{},true);rememberFlow(before)
  }else{sourceId='';flowSession.x=flowSession.y=0}
  body.scrollTop=0;break
 }
 case 'saveFlow':return modal('保存工作流',field('title','名称',flow.title,'text','required'),async x=>{
  const owner=flowSession,doc=owner.doc,pid=project;
  const saved=await api('save',{...flow,...x,kind:'flow',project_id:pid});
  Object.assign(doc,flowDocument(saved),{recover:false});
  const parked=flowProjects.get(pid);
  if(doc===owner.doc&&owner===flowSession)Object.assign(flow,doc.meta);
  else if(doc===owner.doc&&owner===parked?.flowSession)Object.assign(parked.flow,doc.meta);
  await reload(true);if(page==='flow'&&project===pid)paint()
 });
 case 'load':
  if(r?.kind!=='flow'||r.project_id!==project)return;
  if(flowChanged()&&!askUser('打开这个工作流？当前画布未保存的修改将丢失。'))return;
  openFlow(structuredClone(r));body.scrollTop=0;break;
 case 'addNode':{
  const type=$('#nt').value,id='N'+Date.now().toString().slice(-7),model=availableModels()[0]?.id||'';
  const node={id,type,...nextFlowPosition(),model,models:[model,model],text:'',...(type==='debate'?freshDuel():{})};
  return nodeEdit(node,true)
 }
 case 'drop':{
  const before=flowSnapshot();
  flow.nodes=flow.nodes.filter(x=>x!==n);flow.edges=flow.edges.filter(x=>x.from!==v&&x.to!==v);
  rememberFlow(before);break
 }
 case 'node':return nodeEdit(n);
 case 'wire':{
  if(!sourceId){sourceId=v;break}
  let from=sourceId;sourceId='';
  if(v!==from){
   let edge={from,to:v};if(flow.nodes.find(n=>n.id===from).type==='condition')edge.when=askUser('条件成立时运行此分支？取消则为不成立时运行。')?'true':'false';
   const before=flowSnapshot();flow.edges.push(edge);rememberFlow(before)
  }break
 }
 case 'unwire':{
  const before=flowSnapshot();flow.edges.splice(+v,1);rememberFlow(before);break
 }
 case 'runFlow':return modal('运行工作流',field('question','输入任务',flow.question,'area','required')+common()+check('network','允许检索节点将指定检索词发给外部网站')+field('engine','检索来源','web',engines),async x=>{
  let mids=flow.nodes.flatMap(n=>['parallel','debate'].includes(n.type)?n.models:['model','summary'].includes(n.type)?[n.model]:[]);
   for(const node of flow.nodes){
    if(node.type==='debate'&&node.sides){
     if(node.sides.length!==node.models.length||!node.sides.includes('pro')||!node.sides.includes('con'))throw Error('请选择至少一名正方和一名反方');
     if(!Number.isInteger(node.rounds??1)||node.rounds<1||node.rounds>50)throw Error('辩论回合限 1 至 50 轮')
    }
   }
   if(mids.some(mid=>!mid||!model(mid).ready))throw Error(disconnected()?'未接入任何AI':'请先选择可用的模型');
   if(!confirmPay(x,mids))return false;await launch('workflow',{...x,title:flow.title,nodes:flow.nodes,edges:flow.edges,flow_id:flow.id})
 },'运行');
 case 'inspectFlow':{
  const x=T;
  if(x.spec.project_id&&x.spec.project_id!==project)return;
  resetFlow();
  if(flowChanged()&&!askUser('查看执行画布？当前画布未保存的修改将丢失。'))return;
  openFlow(structuredClone({title:x.spec.title,nodes:x.spec.nodes,edges:x.spec.edges,question:x.question}),structuredClone(x.state.nodes||{}));
  return go('flow')
 }
 }
 paint()
}

