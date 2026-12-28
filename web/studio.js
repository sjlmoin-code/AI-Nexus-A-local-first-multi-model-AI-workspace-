'use strict';
// Local preferences contain profile identifiers, never keys or connection objects.
function preference(key,fallback){
 try{return JSON.parse(localStorage.getItem('nexus.'+key)??'null')??fallback}catch{return fallback}
}
function remember(key,value){
 localStorage.setItem('nexus.'+key,JSON.stringify(value))
}
function meetingDefaults(){
 return {speeches:4,rounds:3,quality:'balanced',...preference('defaults',{})}
}
const defaultFormats={text:'文字成果',docx:'Word 报告',pdf:'PDF 报告',xlsx:'Excel 表格',pptx:'PowerPoint 演示文稿',code:'Python 代码包',mp4:'图文短片 MP4',stl:'三维模型 STL'};
const deliveryTips={
 text:'按已确认的分工逐人交付，可导出全文。',
 docx:'各席位的正文合并为一份 Word 报告。',pdf:'各席位的正文合并为一份 PDF 报告。',
 xlsx:'各制作席分别生成工作表，公式作为文字保存。',pptx:'各制作席生成 1 至 6 页可编辑幻灯片。',
 code:'生成 Python 源文件并检查语法，不自动运行。修改已有项目请使用工程任务。',
 mp4:'本机渲染无声图文短片，每页 5 秒。仅支持标题与正文动画。',
 stl:'使用毫米尺寸生成长方体和圆柱网格，不含布尔运算或工程验证。'
};
function deliveryKeys(d){
 const v=d.deliverable||'text';
 return Array.isArray(v)?v:[v]
}
function deliveryOptions(d){
 const selected=deliveryKeys(d);
 return `<div class="delivery-choice">
 <div class="delivery-heading"><b>交付类型</b><small>可多选</small>${btn('workEngineer','工程任务','code-2','bare')}</div>
 <div class="delivery-grid" role="group" aria-label="交付类型">
 ${Object.entries(defaultFormats).map(([k,label])=>`<label title="${e(tr(deliveryTips[k]))}">
 <input name="deliverable" type="checkbox" value="${k}" ${selected.includes(k)?'checked':''}><span>${label}</span></label>`).join('')}
 </div>
 <small id="delivery-info">${deliveryHint(selected)}</small>${workTools(d)}</div>`
}
function deliveryHint(formats){
 return formats.length===1?tr(deliveryTips[formats[0]]):tr('按专长与权限分工，完成后可单独下载或打包下载。')
}
function bindDelivery(d){
 const boxes=[...$$('[name=deliverable]')];
 for(const box of boxes)box.onchange=()=>{
  // The default text-only choice is replaced on the first file selection.
  if(box.checked&&box.value!=='text'&&deliveryKeys(d).join()==='text')boxes[0].checked=false;
  let keys=boxes.filter(x=>x.checked).map(x=>x.value);
  if(!keys.length){boxes[0].checked=true;keys=['text']}
  d.deliverable=keys.length===1?keys[0]:keys;
  $('#delivery-info').textContent=deliveryHint(keys);
  overview();polish()
 }
}
function bundleLink(t){
 const info=t.result?.delivery;
 if(!info?.items?.some(x=>x.ready))return '';
 return btn('fileResult',info.ready?'打包下载':'打包下载已生成文件','download','primary',t.id+'|bundle')
}
function deliveryList(t){
 const items=t.result?.delivery?.items;
 if(!items)return '';
 const rows=items.map(item=>{
  const seat=t.spec.seats.find(s=>t.spec.tool_plan.routes[s.id].tasks.includes(item.fmt));
  const owner=seat?seat.id+' · '+model(seat.model).name:'';
  const ext=item.fmt==='code'?'ZIP':item.fmt==='text'?'TXT':item.fmt.toUpperCase();
  return `<div class="file-row"><span class="file-type">${e(ext)}</span>
   <div><b>${e(tr(defaultFormats[item.fmt]))}</b><small class="row" translate="no">${seat?modelMark(model(seat.model)):""}${e(owner)}</small></div>
   ${item.ready?`<small>${Math.ceil(item.bytes/1024)} KB</small>`+btn('fileResult','单独下载','download','',t.id+'|'+item.fmt)
      :'<small class="gold">'+e(tr(item.error))+'</small>'}</div>`
 }).join('');
 return `<section class="file-list"><div class="delivery-heading"><h3>交付成果</h3>
 <small>${items.filter(i=>i.ready).length} / ${items.length}</small>${bundleLink(t)}</div>${rows}</section>`
}
function workDeliveryLink(t,inDialog=false){
 if(t?.spec?.mode!=='work'||t.status!=='completed')return '';
 const info=t.result?.delivery;
 const download=info?.items?(inDialog?'':bundleLink(t)):
   info?.ready?btn('fileResult','下载交付文件','file-down','primary',t.id):
   info?btn('deliveryIssue','文件未生成','triangle-alert','danger',t.id):'';
 return download+btn('workEngineer','转为工程任务','code-2','bare',t.id)
}
async function getDelivery(value){
 const [id,fmt]=value.split('|');
 const r=await privacyFetch('/api/delivery',{method:'POST',headers:{'Content-Type':'application/json','X-Nexus':$('meta[name=nexus-token]').content},body:JSON.stringify({id,fmt})});
 if(!r.ok)throw Error((await r.json()).error);
 const mime=r.headers.get('content-type')||'';
 const ext=fmt==='text'?'txt':mime.includes('spreadsheetml')?'xlsx':mime.includes('presentationml')?'pptx':mime.includes('wordprocessingml')?'docx':mime.includes('model/stl')?'stl':mime.includes('mp4')?'mp4':mime.includes('pdf')?'pdf':'zip';
 const link=document.createElement('a');
 link.href=URL.createObjectURL(await r.blob());link.download='AI-Nexus-Work-'+id.slice(0,8)+(fmt==='bundle'?'-all':fmt==='code'?'-code':'')+'.'+ext;
 link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
async function engineeringFromWork(id){
 const t=id?await api('task',{id}):null;
 if(t&&t.project!==project)throw Error('请先切换到同一项目');
 const d=t?.spec||discussionDraft();
 const goals=t?Object.values(t.state.assignments||{}).join('\n'):'';
 const goal=[d.question,goals].filter(Boolean).join('\n\n');
 if(goal.length>24000)throw Error('请输入不超过 24000 字的问题');
 closeDialog();
 return panelAction('engineer','',{question:goal,models:(d.seats||[]).map(s=>s.model),background:!!d.background,budget:d.budget,timeout:d.timeout})
}

function showPreferences(){
 const x=meetingDefaults();
 modal('讨论偏好',`<div class="cols">
 ${field('speeches','AI 总发言次数',x.speeches,'number','min="1" max="100" step="1" required')}
 ${field('rounds','最大回合数',x.rounds,'number','min="1" max="50" step="1" required')}
 ${field('quality','运行质量',x.quality,{eco:'经济',balanced:'均衡',high:'高质量'})}
 ${field('tokens','每次最大输出 Token',x.tokens||'','number','min="128" max="8192" step="1"')}
 </div><small>留空时使用质量预设。新设置适用于新讨论。</small>
 ${check('follow','跟随最新发言',localStorage.getItem('nexus.follow')!=='0')}
 ${check('simple','简洁模式',preference('simple',false))}`,a=>{
  const next={quality:a.quality,speeches:+a.speeches,rounds:+a.rounds};
  if(a.tokens)next.tokens=+a.tokens;
  remember('defaults',next);remember('simple',a.simple);
  localStorage.setItem('nexus.follow',a.follow?'1':'0');
  if(!activeTeam&&!hasDiscussionContent(draft))initialize();
  paint()
 })
}
function settingsHub(){
 const group=(name,iconName,content)=>`<section class="card stack"><h3 class="row">${icon(iconName)}${name}</h3>${content}</section>`;
 layout(title('设置')+`<div class="settings-hub">
  ${NexusLocale.card()}
  ${group('外观与配色','palette',`<div class="row">${btn('appearance','外观与配色','paintbrush')}${btn('preferences','讨论偏好','sliders-horizontal')}${btn('defaultOutput','输出控制','gauge')}</div>`)}
  ${settingsNoticeCard()}
  ${group('协作中心','network',`<div class="row">${btn('roles','自定义讨论角色','contact-round')}${btn('page','定时任务','calendar-clock','','schedule')}${btn('page','管理项目','folder-kanban','','project')}</div>`)}
  ${group('费用管理','wallet',`<div class="row">${btn('budget','预算设置','wallet')}${btn('billingPrefs','货币与预警','bell')}${btn('page','成本中心','chart-pie','','cost')}</div>`)}
  ${group('数据与隐私','shield-check',`<div class="row">${btn('privacy','数据与隐私','shield-check','primary')}${btn('privacyLock','立即锁定','lock-keyhole')}${btn('privacyChat','隐私对话','eye-off')}</div>
   <div class="row">${btn('backup','备份数据库','database-backup')}${btn('export','导出全部记录','download')}${btn('page','历史记录','history','','history')}</div>
   <small>备份和导出包含个人资料。恢复备份前请停止服务，再运行 restore.cmd。</small>`)}
  ${group('运行环境','monitor',`<div class="row"><b translate="no">AI Nexus ${e(S.version||'V1.1')} · Windows</b>${btn('page','系统日志','scroll-text','bare','log')}${btn('guide','使用指南','circle-help','bare')}</div>
   <small>仅监听 127.0.0.1。前端断开约 50 秒后暂停未授权后台任务。重启后请手动恢复。</small>`)}
 </div>`)
}

function draftSummary(d){
 const duel=d.mode==='duel',work=d.mode==='work',qty=Number(duel?d.rounds:d.speeches);
 const item=(label,value)=>`<div class="row between"><span class="muted">${label}</span><b>${value}</b></div>`;
 const sides=duel?['pro','con'].map(side=>item(side==='pro'?'正方':'反方',d.seats.filter(s=>s.side===side).length)).join(''):item('参与者',d.seats.length);
 right.innerHTML=box('本次概览',`<div class="discussion-settings">
 ${sides}${item(duel?'最大回合数':'AI 总发言次数','<span id="overview-count">'+e(qty)+'</span>')}
 ${item('最多调用次数','<span id="meeting-calls"></span>')}
 ${item('本次费用上限',money(d.budget??1))}${item('运行超时（秒）',e(d.timeout||900))}
 ${item('允许后台运行',d.background?'✓':'—')}
 ${item('完成提醒',S.notifications?.prefs?.message||S.notifications?.prefs?.sound?'✓':'—')}
 ${work?item('交付类型',deliveryKeys(d).map(k=>e(tr(defaultFormats[k]))).join(' · ')):''}
 <div id="fee-sample"></div></div>`,'clipboard-list')+
 box('参与者',meetingRoster(d),'users');
 meetingPreview(d)
}
function updateEstimate(d,count){
 if(!$('#fee-sample'))return;
 $('#overview-count').textContent=d.mode==='duel'?d.rounds:d.speeches;
 const models=d.seats.map(s=>model(s.model)),tokens=Number(d.tokens||outputControl.qualityLimit(d.quality));
 const priced=models.length&&typeof count==='number'&&models.every(m=>m.ready&&m.input_rate!=null&&m.output_rate!=null&&!m.managed&&!['mock','codex','xai'].includes(m.type));
 if(models.length&&models.every(m=>m.managed||m.id==='mock')){$('#fee-sample').textContent=money(0);return}
 if(!priced){$('#fee-sample').innerHTML=models.length?'<small>暂无法估算费用</small>':'';return}
 const prices=models.map(m=>(4000*m.input_rate+tokens*m.output_rate)/1e6);
 $('#fee-sample').innerHTML='<small>按每次输入 4000 Token 和输出上限估算，实际依用量结算。</small><br><b>'+money(Math.min(...prices)*count)+' – '+money(Math.max(...prices)*count)+'</b>'
}

function billingOptions(){
 const b=preference('billing',{currency:'CNY',rate:1,threshold:80});
 modal('货币与预警',field('currency','货币',b.currency,S.currencies)+
  field('rate','汇率',b.rate,'number','min="0.00000001" step="any" required')+
  '<small id="fx-note">1 '+e(b.currency)+' = '+e(b.rate)+' CNY</small>'+
  field('threshold','预算预警 (%)',b.threshold,'number','required min="1" max="100"')+
  '<small>顶部余额按该汇率折算，实际预算和账本以人民币为准。</small>',a=>{
   remember('billing',{currency:a.currency,rate:a.currency==='CNY'?1:+a.rate,threshold:+a.threshold});refreshTop()
  });
 const rate=dlg.querySelector('[name=rate]'),currency=dlg.querySelector('[name=currency]'),note=$('#fx-note');
 let ver=0;
 const show=()=>{rate.readOnly=currency.value==='CNY';note.textContent='1 '+currency.value+' = '+rate.value+' CNY'};
 rate.oninput=()=>{ver++;show()};show();
 currency.onchange=async()=>{
  const v=++ver;
  rate.value=currency.value==='CNY'?1:'';
  show();if(rate.value)return;
  note.textContent=tr('正在获取汇率…');
  try{
   const r=await api('exchange',{currency:currency.value,refresh:false});
   if(v===ver){rate.value=r.fx_rate;show()}
  }catch{if(v===ver)note.textContent=tr('自动获取或手动填写')}
 }
}
function remainingLabel(st){
 const b=preference('billing',{}),warning=st.monthly_limit>0&&(1-st.remaining/st.monthly_limit)*100>=(b.threshold||80);
 const amount=b.currency&&b.currency!=='CNY'&&b.rate>0?(st.remaining/b.rate).toFixed(2)+' '+b.currency:money(st.remaining);
 return `<b class="${warning?'gold':'mint'}">${warning?icon('triangle-alert'):''}${e(amount)}</b>`
}
function recentLinks(){
 const list=ownJobs().filter(t=>t.kind!=='probe').slice(0,5);
 if(!list.length||page==='home')return '';
 return `<details class="nav-recent" data-group="recent" ${preference('recent',true)?'open':''}>
 <summary>${icon('clock-3')}<span>最近使用</span>${icon('chevron-down')}</summary>${list.map(t=>
 `<button type="button" data-a="open" data-v="${e(t.id)}" class="bare ${current===t.id?'on':''}"><span translate="no" title="${e(t.question)}">${e(t.question||t.id)}</span></button>`).join('')}</details>`
}
function homeMulti(){
 const entry=homeInput(),models=orderedModels(availableModels()),picked=entry.multi?.length?entry.multi:entry.chosen?[entry.id]:[];
 modal('选择模型',`<div class="seat-list">${models.map(m=>`<label class="seat-choice">
  <input type="checkbox" value="${e(m.id)}" ${picked.includes(m.id)?'checked':''}>${modelMark(m)}
  <span translate="no"><b>${e(modelTitle(m))}</b><small>${e(m.model)}</small></span>${badge(classNames[m.category])}</label>`).join('')}</div>
  <small>最多 8 个席位</small>`,()=>{
    const ids=[...dlg.querySelectorAll('input:checked')].map(x=>x.value);
    if(ids.length>8)throw Error('最多 8 个席位');
    if(ids.length>1&&ids.includes('mock'))throw Error('离线演练不能与真实模型混用');
    entry.multi=ids;
    entry.chosen=!!ids.length;
    if(ids.length)entry.id=ids[0];
    paint()
  },'确认添加')
}
function homeChips(entry){
 return (entry.multi||[]).map(id=>`<button class="home-chip" type="button" data-a="unpickHome" data-v="${e(id)}">${modelMark(model(id))}<span translate="no">${e(modelTitle(model(id)))}</span>${icon('x')}</button>`).join('')
}
async function homeFiles(files){
 const entry=homeInput(),owner=project;
 if(!files.length)return;
 const parts=[];
 for(const file of files){
  if(file.size>8_000_000)throw Error('文件超过 8 MB');
  const bytes=new Uint8Array(await file.arrayBuffer());let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  const text=await api('extract',{data:btoa(raw),name:file.name});
  parts.push('【'+file.name+'】\n'+text)
 }
 if(project!==owner||page!=='home')return;
 const text=[entry.text,...parts].filter(Boolean).join('\n\n');
 if(text.length>24000)throw Error('文本过长，请改用个人知识库。');
 if(!askUser('将提取的文字插入输入框，发送时所选模型可见。继续吗？'))return;
 entry.text=text;$('#prompt').value=text;$('#prompt').focus()
}
function wireHome(){
 const node=$('.home-composer');
 node.ondragover=ev=>{if(ev.dataTransfer.types.includes('Files')){ev.preventDefault();node.classList.add('is-over')}};
 node.ondragleave=()=>node.classList.remove('is-over');
 node.ondrop=ev=>{
  ev.preventDefault();node.classList.remove('is-over');
  homeFiles([...ev.dataTransfer.files]).catch(err=>toast(err.message))
 }
}

const presetTopics=[
 ['学习计划','work','为我安排一周学习计划，列出每日练习和自测方式。'],
 ['论文选题','chat','比较备选论文题目的研究价值、可行性和资料来源。'],
 ['毕业设计','chat','评估毕业设计的范围、实现难度、时间安排和验收标准。'],
 ['编程项目','work','按模块分工实现一个 Python 小项目，附测试用例。','code'],
 ['商业分析','chat','分析目标人群、成本结构、收入来源及需要验证的关键假设。'],
 ['方案比较','duel','方案 A 是否比方案 B 更值得采用？'],
 ['产品评审','chat','评审产品需求，找出用户痛点、遗漏场景与验收条件。'],
 ['个人决策','chat','比较我的备选方案，指出取舍、风险和可逆性。'],
 ['观点验证','duel','现有证据是否足以支持这个观点？'],
 ['交叉检查','chat','请独立检查材料中的数据、推理和证据，列出需要复核之处。'],
 ['项目分工','work','拆分项目里程碑、负责人、依赖关系和验收标准。'],
 ['方案改进','work','找出原方案的不足并交付可执行的改进版。']
];
function kitKey(kind){return 'kits.'+project+'.'+kind}
function getKits(kind){return preference(kitKey(kind),[])}
function kitShelf(kind){
 const teams=kind==='teams',saved=getKits(kind);
 const item=(k,i,built=false)=>{
  const missing=teams&&k.seats.some(s=>!availableModels().some(m=>m.id===s.model));
  return `<div class="kit-row"><button type="button" class="bare" data-a="applyKit" data-v="${kind}/${i}" ${missing?'disabled':''}>
   <span ${built?'':'translate="no"'}>${e(k.name)}</span><small>${k.mode==='duel'?'辩论':k.mode==='work'?'Work':'Chat'}</small>
   ${teams?'<span class="kit-faces">'+k.seats.map(s=>model(s.model).id?modelMark(model(s.model)):icon('circle-alert')).join('')+'</span>':''}
   ${missing?'<small>模型不可用</small>':''}</button>
   ${built?'':btn('removeKit','','trash-2','bare',kind+'/'+i,'删除')}</div>`
 };
 modal(teams?'选择团队':'讨论模板',`<div class="row">${btn('saveKit',teams?'保存为团队':'保存为模板','plus','',kind)}</div>
 <div class="kit-list">${saved.map((k,i)=>item(k,i)).join('')|| (teams?empty('尚未保存团队'):'')}
 ${teams?'':presetTopics.map(([name,mode],i)=>item({name,mode},-(i+1),true)).join('')}</div>`)
}
function saveKit(kind){
 const d=discussionDraft(),team=kind==='teams';
 if(team&&(!d.seats.length||meetingProblem(d)))throw Error('请先选好参与者');
 if(!team&&!d.question.trim())throw Error('请先填写议题或任务。');
 const key=kitKey(kind);
 modal(team?'保存为团队':'保存为模板',field('name','名称','','text','required maxlength="60"')+
  '<small>'+(team?'保存模型、角色、分组和输出设置，不保存议题或资料。':'保存当前议题和模式。请先移除敏感内容。')+'</small>',a=>{
   const name=a.name.trim();if(!name)return false;
   const rows=getKits(kind),prev=rows.find(x=>x.name===name);
   if(prev&&!askUser('覆盖同名配置？'))return false;
   const entry={name,mode:d.mode};
   if(team)Object.assign(entry,{speeches:+d.speeches,rounds:+d.rounds,quality:d.quality,tokens:d.tokens??null});
   if(team)entry.seats=d.seats.map(({model,role,side,blind,thinking})=>({model,role,side,blind,thinking}));
   else Object.assign(entry,{question:d.question,deliverable:d.deliverable});
   remember(key,[entry,...rows.filter(x=>x!==prev)]);toast('已保存到本地')
  })
}
function applyKit(value){
 const [kind,index]=value.split('/'),i=Number(index),d=discussionDraft(),before=snapshotDraft(d);
 const k=getKits(kind)[i];
 if(kind==='teams'){
  k.seats.forEach(s=>selectedModel(s.model));
  if(d.seats.length&&!askUser('替换当前参与者？'))return;
  if(d.memory_ids.length||d.position||d.reasons){
   if(!askUser('更换参与者将清除已引用资料和个人立场，继续吗？'))return;
   d.memory_ids=[];d.position='';d.reasons=''
  }
  const {name,...fields}=k;Object.assign(d,fields);if(!d.tokens)delete d.tokens;customSpeechLimit.add(d)
 }else{
  if(d.question.trim()&&!askUser('替换当前议题？'))return;
  d.work_query='';
  if(k){d.question=k.question;d.mode=k.mode;d.deliverable=k.deliverable||'text'}
  else{
   const [,mode,text,fmt]=presetTopics[-i-1];d.mode=mode;d.question=tr(text);d.deliverable=fmt||'text'
  }
 }
 d.auto_work=false;rememberDraft(d,before);closeDialog();paint();$('#question')?.focus()
}

function modelShelfState(){
 return {stars:[],order:[],...preference('modelShelf',{})}
}
function orderedModels(rows){
 const {stars,order}=modelShelfState();
 const pos=m=>order.includes(m.id)?order.indexOf(m.id):order.length;
 return [...rows].sort((a,b)=>Number(stars.includes(b.id))-Number(stars.includes(a.id))||pos(a)-pos(b))
}
function sortTile(source,target){
 const state=modelShelfState();
 const order=orderedModels(S.models).map(m=>m.id);
 const to=order.indexOf(target),from=order.indexOf(source);
 if(to<0||from<0||from===to)return;
 if(state.stars.includes(source)!==state.stars.includes(target))return toast('收藏模型优先显示');
 order.splice(from,1);order.splice(to,0,source);
 remember('modelShelf',{...state,order});refreshModelList()
}
function modelHealth(m){
 const probe=S.jobs.find(j=>j.kind==='probe'&&j.model===m.id&&['completed','failed'].includes(j.status));
 const last=preference('probes',{})[m.id];
 const data=last?.revision===m.revision?last:null;
 const failed=data?.failed??(probe?.status==='failed'&&!m.verified);
 const valid=m.verified||m.managed||['mock','codex'].includes(m.id)||data&&!failed;
 const state=!m.enabled?'off':failed?'fail':valid?'ok':'unknown';
 const label=!m.enabled?'已停用':failed?'连接失败':valid?m.managed?'运行中':m.id==='mock'?'离线演练':'已验证':'未验证';
 const detail=data?[data.stamp,data.failed?S.jobs.find(j=>j.id===data.job)?.error:''].filter(Boolean).join(' · '):'';
 return `<small class="model-health" title="${e(detail||label)}"><i class="dot ${state}"></i><span>${label}</span></small>`
}
function recordProbe(t){
 if(t.kind!=='probe'||!['completed','failed'].includes(t.status))return;
 const m=model(t.spec.model),results=preference('probes',{});
 if(!m.id||results[m.id]?.job===t.id)return;
 if(results[m.id]?.stamp>t.updated)return;
 results[m.id]={revision:m.revision,job:t.id,failed:t.status==='failed',stamp:t.updated};
 remember('probes',results)
}
function modelMenu(id){
 const m=selectedModel(id);
 modal('模型操作',`<div class="row">${modelMark(m)}<b translate="no">${e(modelTitle(m))}</b>${modelHealth(m)}</div>
 <div class="kit-list model-menu">
 ${id==='mock'?'':btn('runProbe','测试连接','activity','bare',id)}
 ${['codex','mock'].includes(id)||m.managed?'':btn('copyConfig','复制配置','copy','bare',id)}
 ${btn('modelPast','查看使用记录','history','bare',id)}
 ${btn('disableProfile','暂时停用','pause','bare',id)}
 ${btn('deleteModel','删除模型','trash-2','bare tile-delete',id)}
 </div>`)
}
const studioActions={
 appearance:()=>appearanceSettings(),preferences:showPreferences,defaultOutput:()=>outputControl.open(),
 billingPrefs:billingOptions,homeMulti,unpickHome:id=>{
  const entry=homeInput();entry.multi=entry.multi.filter(mid=>mid!==id);
  entry.chosen=!!entry.multi.length;entry.id=entry.multi[0]||entry.id;paint()
 },
 homeAttach:()=>pickFile(f=>homeFiles([f]),'.txt,.md,.html,.htm,.pdf,.docx,.csv'),
 homeDuel:()=>startMeeting('duel'),
 homeSingle:()=>{const entry=homeInput();entry.multi=[];entry.chosen=false;paint();$('#prompt').focus()},
 kitShelf,saveKit,applyKit,
 removeKit:v=>{
  const [kind,i]=v.split('/'),rows=getKits(kind);
  if(!askUser('确定删除此配置？'))return;
  rows.splice(+i,1);remember(kitKey(kind),rows);kitShelf(kind)
 },
 modelMenu,modelPast:id=>openModelHistory(id),
 modelStar:id=>{
  const state=modelShelfState();
  state.stars=state.stars.includes(id)?state.stars.filter(v=>v!==id):[id,...state.stars];
  remember('modelShelf',state);refreshModelList()
 },
 copyConfig:id=>{const m=selectedModel(id);configure('new',m.category,m.type,{...m,permissions:undefined})},
 runProbe:id=>{closeDialog();return panelAction('probe',id)},
 disableProfile:async id=>{
  if(!askUser('暂时停用此模型？可在接入选项中恢复。'))return;
  await api('model',{id,enabled:false});closeDialog();await reload(true);paint()
 },
 workEngineer:engineeringFromWork,fileResult:getDelivery,
 deliveryIssue:async id=>{
  const t=await api('task',{id});
  modal('文件未生成','<p>'+e(t.result?.delivery?.error)+'</p>'+btn('libSingle','导出全文','download','',id))
 }
};
