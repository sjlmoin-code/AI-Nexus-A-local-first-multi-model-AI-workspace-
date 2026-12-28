'use strict';
const classNames={chat:'Chat',agent:'Agent'};
const providerNames={
 deepseek:'DeepSeek',openai:'OpenAI GPT',claude:'Claude · Anthropic',gemini:'Google Gemini',
 qwen:'阿里云百炼 · Qwen',zhipu:'智谱 · GLM',minimax:'MiniMax',kimi:'Kimi · 月之暗面',
 xai:'Grok · xAI',stepfun:'阶跃星辰 · StepFun',
 custom:'自定义 · OpenAI Compatible'
};
let shelf='all',activeChat='';
const allowedModel=m=>projectObj().models.includes(m.id);
const availableModels=()=>S.models.filter(m=>m.ready&&allowedModel(m));
const modelTitle=m=>m.name+(m.id==='mock'?' · 模拟':'')+
 (S.models.some(x=>x.name===m.name&&x.id!==m.id)?' · '+m.model+' · '+m.id.slice(-6):'');
const profileIcon=m=>modelMark(m);
function groupedOptions(currentId,onlyReady=false){
 return Object.entries(classNames).map(([cat,name])=>{
   let rows=S.models.filter(x=>x.enabled&&x.category===cat&&allowedModel(x)&&(!onlyReady||x.ready));
   return rows.length?`<optgroup label="${name}">${opts(Object.fromEntries(rows.map(x=>[x.id,modelTitle(x)+(x.ready?'':' · 未就绪')])),currentId)}</optgroup>`:''
 }).join('')
}
function selectedModel(id){
 const m=model(id);if(!m.ready)throw Error('该模型未就绪，请先配置或启动模型');
 if(!allowedModel(m))throw Error('当前项目尚未授权这个模型。请到项目中心编辑授权，或切换至个人空间。');
 return m
}
const disconnected=()=>!S.models.some(m=>m.ready);
function disconnectedPanel(){
 return `<section class="no-ai"><div class="plug-icon">${icon('unplug')}</div><h2>未接入任何AI</h2>
 <div class="row">${btn('newModel','添加模型','plus','primary','chat')}${page==='use'?'':btn('page','模型使用','panels-top-left','bare','use')}</div></section>`
}
function connectionRows(rows){
 return rows.map(m=>`<div class="item row">${!m.enabled?modelHealth(m):''}
 <div class="space"><b translate="no">${e(modelTitle(m))}</b><br><small>${e([classNames[m.category],m.provider,m.version||m.model,m.status].filter(Boolean).join(' · '))}</small></div>
 ${btn('configure','查看配置','settings','',m.id)}${deleteModelButton(m)}</div>`).join('')
}
function connections(){
 const pending=S.models.filter(m=>m.enabled&&!m.ready&&!m.managed);
 const saved=S.models.filter(m=>!m.enabled&&!m.managed&&(m.id==='codex'||m.id==='mock'||m.has_key||!m.builtin||m.base_url&&m.type==='custom'||m.name!==S.presets[m.type]?.name));
 const managed=S.models.filter(m=>m.managed&&!m.ready);
 const blocked=S.models.filter(m=>m.ready&&!allowedModel(m));
 const controls=S.local_qwen?.includes('运行中')?btn('localStop','停止本地模型','square'):btn('localStart','启动本地千问','play');
 const local=`<section class="stack local-options"><div class="row"><div class="space"><h3 class="row">${icon('cpu')}本地千问</h3><small>${e(S.local_qwen)}</small></div>${controls}</div>
 <small>Qwen3 0.6B 使用本机 CPU 运行。启动时保留其他兼容接口。</small>${connectionRows(managed)}</section>`;
 const restore=saved.length?`<details class="api-properties"><summary>恢复接入（${saved.length}）</summary><div class="stack"><small>选择要恢复的模型，勾选「启用此配置」并保存。其他配置保持停用。</small>${connectionRows(saved)}</div></details>`:'';
 const waiting=pending.length?`<details class="api-properties"><summary>待配置（${pending.length}）</summary><div class="stack">${connectionRows(pending)}</div></details>`:'';
 const scope=blocked.length?`<small>还有 ${blocked.length} 个已接入的模型未获当前项目授权。切换到个人空间可查看和编辑，或前往「项目中心」授权。</small>`:'';
 modal('接入选项',local+restore+waiting+scope+`<div class="row">${btn('refreshConnections','重新检测','refresh-cw','bare')}<div class="space"></div>${btn('newModel','添加模型','plus','primary','chat')}</div>`)
}
function chatFields(m,x,includeOutput=true){
 return field('system','对话偏好（可选）',x.system||'','area','maxlength="2000" placeholder="例如：先说结论，再举一个例子。"')+
 common(x)+(includeOutput?field('tokens','每次最大输出 Token',x.tokens??2400,'number','min=128 max=8192 required'):'')+
 (m.type==='deepseek'?check('thinking','思考模式',x.thinking):'')
}
function avatarEditor(m){
 return `<div class="avatar-editor">
   <div class="avatar-preview">${modelMark(m)}</div>
   <div><b>模型头像</b><small>PNG · JPG · WebP · ≤ 8 MB</small></div>
   <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
   <button type="button" class="avatar-pick">${icon('image-plus')}<span>上传头像</span></button>
   <button type="button" class="avatar-reset bare">恢复默认头像</button>
 </div>`
}
function bindAvatar(m,adding){
 const root=dlg.querySelector('.avatar-editor'),file=root.querySelector('input');
 const reset=root.querySelector('.avatar-reset'),pick=root.querySelector('.avatar-pick');
 const type=dlg.querySelector('[name=type]'),id=dlg.querySelector('#model-id');
 let change=adding?m.pendingAvatar:undefined,loading=false;
 function show(){
  const avatar=change===undefined?m.avatar:change;
  root.querySelector('.avatar-preview').innerHTML=modelMark({...m,avatar,model:id?.value??m.model});
  reset.disabled=loading||!avatar;pick.disabled=loading;
  if(type)type.disabled=loading
 }
 pick.onclick=()=>file.click();
 reset.onclick=()=>{change=null;show()};
 file.onchange=async()=>{
  const f=file.files[0];file.value='';
  if(!f)return;
  if(f.size>8*1024*1024||!['image/png','image/jpeg','image/webp'].includes(f.type))return toast(tr('请选择 8 MB 以内的 PNG、JPG 或 WebP 图片'));
  loading=true;show();
  let img;
  try{
   img=await createImageBitmap(f);
   const size=Math.min(img.width,img.height),canvas=document.createElement('canvas');
   canvas.width=canvas.height=160;
   const ctx=canvas.getContext('2d');
   ctx.imageSmoothingQuality='high';
   ctx.drawImage(img,(img.width-size)/2,(img.height-size)/2,size,size,0,0,160,160);
   change=canvas.toDataURL('image/png')
  }catch{if(root.isConnected)toast(tr('头像图片无效'))}
  finally{img?.close();loading=false;show()}
 };
 id?.addEventListener('input',show);
 show();
 return ()=>{if(loading)throw Error(tr('正在处理头像'));return change}
}
function configure(id='new',category='chat',kind='deepseek',copy=null){
 const adding=id==='new',m=adding?{...S.presets[kind],...copy,avatar:undefined,id,category,name:copy?.name?copy.name+' (2)':'',enabled:true,has_key:false,builtin:false}:model(id);
 const isApi=!['codex','mock'].includes(m.type)&&!m.managed;
 const chatOptions=`<details class="default-chat"><summary>${icon('sliders-horizontal')}<span>对话设置</span><small>仅对新对话生效</small></summary><div class="stack">${chatFields(m,m.chat_defaults||{})}</div></details>`;
 const identity=`${avatarEditor(m)}<div class="config-pair">
   ${field('name','显示名称',m.name,'text','maxlength="80" required placeholder="例如 研究助手"')}
   ${field('category','分类',m.category,{chat:'Chat · 对话模型',agent:'Agent · 智能体'})}
 </div>
 <div id="instruction" hidden>${field('instruction','智能体专长与任务指引（可选，仅用于分配任务）',m.instruction||'','area','maxlength="2000" placeholder="例如：先识别需求中的假设，再给出可检验的方案。"')}</div>`;
 const enabled=adding?'':check('enabled','启用此配置',m.enabled);
 let form='<section class="config-editor">';
 let picker;
 if(isApi){
   const custom=m.type==='custom';
   const provider=adding?field('type','供应商',kind,Object.fromEntries(Object.entries(providerNames).filter(([id])=>S.presets[id]))):
     `<div class="label"><span>供应商</span><div class="config-provider">${modelMark(supplierProfile(m.type))}${e(providerNames[m.type]||m.provider)}</div></div>`;
   const access=adding?'':`<details class="api-properties" ${m.enabled?'':'open'}>
     <summary>${icon('settings')}<span>接入选项</span><small>${e(m.status||'已配置')}</small></summary>
     <div class="stack">${enabled}${m.has_key?check('clear_key','清除已保存的 API Key'):''}</div></details>`;
   form+=`<div class="config-pair config-source">
     <div class="config-endpoint">${provider}${custom?'':`<small class="api-url" translate="no">${e(m.base_url)}</small>`}</div>
     ${modelPicker(m)}
   </div>
   ${custom?field('base_url','接口基址（不含 /chat/completions）',m.base_url,'url','required placeholder="https://服务域名/v1"'):''}
   ${identity}
   ${apiKeyFields(m)}${accountButton(m)}
   <small class="config-safety">${icon('shield-check')}<span>保存时不调用模型，发送前会提示费用。密钥由当前 Windows 账户加密保存。</span></small>
   <div class="config-options">${rateFields(m)}${chatOptions}${toolEditor(m)}${access}</div>`
 }else{
   form+=`<div class="row">${profileIcon(m)}<b>${e(m.provider)}</b><small class="model-code">${e(m.model)}</small>${badge(m.status||'已配置')}</div>`;
   if(m.type!=='mock'&&!m.managed)form+=field('model','供应商模型 ID',m.model,'text','maxlength="160" required');
   form+=identity+`<div class="config-options">${chatOptions}${toolEditor(m)}</div>`+enabled;
 }
 form+='</section>';
 modal(adding?'添加模型':'编辑模型',form,async a=>{
   if(isApi){
     const local=m.type==='custom'&&['localhost','127.0.0.1','[::1]'].includes(new URL(a.base_url).hostname);
     a.confirmed_rates=true;
     if(!local&&!m.has_key&&!a.key.trim()&&(adding||a.enabled))throw Error('远程 API 需要密钥，请在 API Key 栏填写');
     if(a.clear_key&&a.key.trim())throw Error('请在更换密钥和清除密钥之间选择一项');
     if(a.clear_key&&!askUser('确定清除这项配置中保存的密钥？'))return false;
     if(picker?.pending()&&!askUser('还在查询最新报价。要按当前表单中的单价保存吗？'))return false;
     if(!adding&&m.type==='custom'&&a.base_url.replace(/\/+$/,'')!==m.base_url&&m.has_key&&!a.key.trim()&&!local)throw Error('更换地址不会继承密钥，请为新接口填写密钥');
   }
   const chat_defaults={};
   for(const key of ['system','budget','timeout','background','tokens','thinking']){
     if(Object.hasOwn(a,key)){chat_defaults[key]=a[key];delete a[key]}
   }
   delete a[''];
   const saved=await api('model',{id,...a,avatar:readAvatar(),chat_defaults,permissions:readTools(),revision:adding?undefined:m.revision});
   const secret=dlg.querySelector('input[name=key]');if(secret)secret.value='';
   await reload(true);
   const lastModel=saved.id;shelf='all';modelSearch='';
   if(!activeTeam&&!hasDiscussionContent(draft))initialize();
   pickedModel=lastModel;go('use');
   const updated=model(lastModel);
   const hint=!updated.enabled?'，已停用':!updated.ready?'，可在「接入选项」查看状态':!allowedModel(updated)?'，请在「项目中心」授权后使用':'';
   toast('已保存「'+updated.name+'」'+hint);
   requestAnimationFrame(()=>{let tile=$$('.model-tile').find(el=>el.dataset.profile===lastModel);tile?.scrollIntoView({block:'nearest'})})
 },adding?'保存模型':'保存更改');
 const readAvatar=bindAvatar(m,adding);
 bindToolEditor();
 let cat=dlg.querySelector('[name=category]'),instruction=$('#instruction');
 cat.onchange=()=>instruction.hidden=cat.value!=='agent';cat.onchange();
 if(isApi)picker=setupModelPicker(m,setupQuoteEditor(m));
 const defaults=dlg.querySelector('.default-chat');
 defaults.addEventListener('invalid',()=>defaults.open=true,true);
 if(adding){
   decorateModelPicker(dlg.querySelector('[name=type]'),supplierProfile);
   dlg.querySelector('[name=type]').onchange=ev=>{
     const currentName=dlg.querySelector('[name=name]').value,oldInstruction=dlg.querySelector('[name=instruction]').value;
     const prefs=[...defaults.querySelectorAll('[name]')].map(el=>[el.name,el.type==='checkbox'?'checked':'value',el.type==='checkbox'?el.checked:el.value]);
     const permissions=readTools(),opened=dlg.querySelector('.tool-editor').open;
     configure('new',cat.value,ev.target.value,{permissions,name:'',pendingAvatar:readAvatar()});
     dlg.querySelector('.tool-editor').open=opened;
     dlg.querySelector('.default-chat').open=defaults.open;
     for(const [name,key,value] of prefs){
       const input=dlg.querySelector('.default-chat [name="'+name+'"]');if(input)input[key]=value
     }
     dlg.querySelector('[name=name]').value=currentName;dlg.querySelector('[name=instruction]').value=oldInstruction;
   }
 }
}
const chatDrafts=new Map(),chatSettings=new Map(),sendingChats=new Set();
async function copyChat(index){
 const item=T?.kind==='chat'&&T.state.history?.[Number(index)];
 if(!item?.text)return;
 try{
  await navigator.clipboard.writeText(item.text);
  toast('已复制回答')
 }catch{
  modal('复制回答',field('copy','请选择并复制以下内容',item.text,'area','readonly'));
  dlg.querySelector('[name=copy]').select()
 }
}
function chatRows(){
 const rows=S.jobs.filter(j=>j.kind==='chat'&&j.project===project);
 return rows.length?`<div class="stack conversations">${rows.map(j=>`<div class="row tight"><button data-a="open" data-v="${e(j.id)}" translate="no" class="thread space ${j.id===current?'on':''}"><span><b>${e(model(j.model).name)}</b><small>${e(j.question.slice(0,60))}</small></span></button>${j.id!==current&&!['queued','running'].includes(j.status)?btn('delete','','trash-2','bare',j.id,'删除这段对话'):''}</div>`).join('')}</div>`:empty('暂无历史对话')
}
function chatKey(){return project+'/'+(current||'new/'+activeChat)}
function chatPreferences(m){
 return {budget:1,...m.chat_defaults,...chatSettings.get(chatKey())}
}
function chatComposer(m,thread=false,waiting=false){
 const key=chatKey(),prefs=thread?T.spec:chatPreferences(m);
 const placeholder=waiting?'可以先写下一条，回复完成后再发送…':(thread?'继续追问':'输入问题')+'…　Ctrl + Enter 发送';
 // Keep the same editable element across status changes, including IME composition.
 if($('.chat-compose #reply')?.dataset.key!==key){
  foot.innerHTML=`<div class="row chat-compose"><textarea id="reply" aria-label="聊天消息" maxlength="24000" data-key="${e(key)}">${e(chatDrafts.get(key)||'')}</textarea>${thread?'':btn('chatSettings','','sliders-horizontal','bare','','设置对话偏好和预算')}${btn(thread?'say':'askFirst','发送','send','primary')}</div><small></small>`
 }
 const field=$('#reply'),button=$('.chat-compose .primary');
 if(thread)$('.chat-compose [data-a=chatSettings]')?.remove();
 field.placeholder=placeholder;
 field.oninput=ev=>chatDrafts.set(key,ev.target.value);
 button.dataset.a=thread?'say':'askFirst';
 button.disabled=waiting||sendingChats.has(key);
 button.dataset.disabled=String(button.disabled);
 button.title=button.disabled?'正在等待回答…':'发送';
 const quote=m.id==='mock'?'模拟演练':m.id==='codex'?'消耗订阅额度':m.managed?'本地模型':'整段对话预算 '+money(prefs.budget??1);
 $('.chat-compose+small').innerHTML=`<span translate="no">${e(m.name)}</span> · <span>${e(quote)}</span> · <span>仅使用本对话的近期上下文</span>`
}
function chatLobby(){
 const m=availableModels().find(x=>x.id===activeChat);
 if(!m)return go('use');
 right.innerHTML=box('历史对话',chatRows(),'messages-square')+budget();
 layout(`<div class="stack chat-log"><div class="row">${btn('page','模型使用','arrow-left','bare','use','返回模型使用')}${badge('Chat','green')}<div class="space"></div>
 ${btn('privacyChat','隐私对话','eye-off','bare',m.id)}${btn('outputControl','输出控制','sliders-horizontal','bare')}${btn('chatHistory','历史','history','bare')}${btn('join','加入讨论','users','',m.id)}</div>
 <div class="chat-welcome">${profileIcon(m)}<h2>与 ${e(m.name)} 对话</h2>
 <p class="caption">${e(m.model||m.provider)}　${badge(classNames[m.category])}</p>
 <p class="caption">${m.id==='mock'?'本模型仅用于离线演练。':'在下方输入问题。对话记录保存在本机。'}</p></div></div>`);
 chatComposer(m)
}
function chatView(){
 const m=model(T.spec.model),s=T.state,h=s.history||[],done=T.status==='completed',active=['queued','running'].includes(T.status);
 activeChat=m.id;
 const controls=active?btn('pause','暂停','pause'):['failed','paused'].includes(T.status)?btn('resume','重试 / 继续','play'):'';
 const back=chatReturn==='history'?'历史记录':chatReturn==='favorites'?'收藏夹':chatReturn==='home'?'首页':chatReturn==='jobs'?'执行任务':'模型使用';
 const buttons=btn('page',back,'arrow-left','bare',chatReturn)+btn('chatHistory','','history','bare','','历史对话')+btn('outputControl','','sliders-horizontal','bare','','输出控制')+(typeof libraryStar==='function'?libraryStar(T):'')+(done?btn('exportAll','导出全文','download'):'')+btn('openChat','新对话','plus','',m.id)+btn('join','加入讨论','users','',m.id);
 const spent=T.usage.reduce((a,b)=>a+(b.amount??b.hold??0),0),windowInfo=s.context;
 const note=windowInfo&&(windowInfo.omitted||windowInfo.partial)?`<p class="gold small">本轮上下文已省略 ${windowInfo.omitted} 条早期消息${windowInfo.partial?'，部分内容为节选':''}。完整记录保留在本机。</p>`:'';
 layout(`<div class="stack chat-log"><div class="row">${modelMark(speakerProfile(T,T.spec.model))}<div class="space"><h2>${e(m.name)}</h2><small>${e(m.model)} · ${e(classNames[m.category])}</small></div>${buttons}</div>
 ${m.id==='mock'?badge('离线模拟，回答仅供演练','warn'):''}
 ${h.map((x,i)=>`<article class="bubble ${x.role==='user'?'chat-user':'chat-answer'}">${x.role==='assistant'?modelMark(speakerProfile(T,T.spec.model)):''}<div class="row"><b>${e(x.role==='user'?'我':m.name)}</b><small>${e(x.stamp?.slice(11,16))}</small>${x.role==='assistant'?(typeof libraryStar==='function'?libraryStar(T,i):'')+btn('copyChat','','copy','bare',i,'复制回答')+btn('exportOne','','download','bare',i,'导出回答'):''}</div>${x.role==='user'?`<p>${e(x.text)}</p>`:playback.answer(T,x,i)}</article>`).join('')}
 <div class="stack" id="live"></div>${T.error?`<div class="item gold">${e(T.error)}</div>`:''}${note}
 ${done?'':`<div class="row">${stateTag(T.status)}${controls}${T.status!=='cancelled'?btn('cancel','取消','x','bare'):''}</div>`}</div>`);
 right.innerHTML=box('本次对话',`<div class="row between">${stateTag(T.status)}<small>${h.filter(x=>x.role==='assistant').length} 轮回答</small></div><p>${m.id==='codex'?'使用订阅额度':'API 占用 '+money(spent)+' / '+money(T.spec.budget??1)}</p><small>下次提问最多带入最近 12 轮，长对话会截取近期内容。</small>`,'message-circle')+box('历史对话',chatRows(),'history')+budget();
 streamView();
 if((done||active)&&m.ready&&allowedModel(m))chatComposer(m,true,active);
 else foot.innerHTML=active?'<small>正在等待回答…</small>':done?btn('page','检查模型与项目授权','settings-2','','use'):btn('openChat','新对话','plus','',m.id)
}
// Both the home screen and the model lobby require the same cost confirmation.
async function beginChat(m,question,accepted){
 const key=chatKey();
 if(sendingChats.has(key))return;
 const spec={...chatPreferences(m),model:m.id,question};
 if(!confirmPay(spec,[m.id]))return;
 const source=project,origin=page;
 sendingChats.add(key);
 try{
  const id=await api('create',{kind:'chat',spec:{project_id:source,...spec}});
  accepted(id);chatSettings.delete(key);
  await reload();
  if(page===origin&&project===source&&!current&&activeChat===m.id){playback.watch(id);await openTask(id)}
 }finally{sendingChats.delete(key)}
}
async function sendChat(first){
 const input=$('#reply'),raw=input?.value,txt=raw?.trim(),key=chatKey();
 if(!txt)return input?.focus();
 if(sendingChats.has(key)||(!first&&T?.status!=='completed'))return;
 const m=selectedModel(first?activeChat:T.spec.model),owner=project;
 // Reset the input as soon as the request starts. Restore it on failure
 // only if the user has not already started another message.
 function release(){
  chatDrafts.delete(key);input.value='';input.focus()
 }
 function restore(){
  if(chatDrafts.has(key))return;
  chatDrafts.set(key,raw);
  if(chatKey()===key&&$('#reply'))$('#reply').value=raw
 }
 if(first){
  release();
  let created=false;
  try{
   await beginChat(m,txt,id=>{
    created=true;
    const next=chatDrafts.get(key);
    if(next&&page==='chat'&&!current&&project===owner&&activeChat===m.id){
     chatDrafts.set(owner+'/'+id,next);chatDrafts.delete(key)
    }
    // Input can still arrive while the new transcript is being fetched.
    if(input.isConnected){
     input.dataset.key=owner+'/'+id;
     input.oninput=()=>chatDrafts.set(owner+'/'+id,input.value)
    }
   })
  }finally{if(!created)restore()}
  return
 }
 if(!confirmPay({...T.spec},[m.id]))return;
 const target=current,after=T.state.history?.length||0;
 release();sendingChats.add(key);
 try{
  await api('control',{id:target,action:'command',command:{action:'say',text:txt}});
   if(current===target)playback.watch(target,after)
 }catch(err){restore();throw err}
 finally{sendingChats.delete(key)}
 if(current===target)await refreshTask(true)
}
function joinDraft(id){
 const m=selectedModel(id);
 if(T?.kind==='chat'&&T.project!==project)throw Error('请先切换到同一项目');
 const defined=hasDiscussionContent(draft);
 if(defined&&!askUser('替换当前未提交的讨论草稿？不会带入聊天记录。'))return;
 initialize();
 draft.seats.push({model:id,role:'',side:'pro'});
 go('new');$('#question').focus();toast('已选中「'+m.name+'」。请填写公开议题并确认席位，单聊内容不会自动共享。')
}
const assistantActions={
 deleteModel,clearTeam,undoBoard,clearModelSearch,resetBoard,pickModel,chooseMode:mode=>chooseMode(mode),addMember,removeMember,moveSide,makeLead,enterMode,useHistory,connections,
 refreshConnections:async()=>{await reload(true);paint();if(dlg.open)connections()},
 newModel:v=>configure('new',v||'chat'),
 shelf:filterModelShelf,
 openChat:id=>{selectedModel(id);activeChat=id;go('chat');$('#reply')?.focus()},
 chatSettings:()=>{
  const key=chatKey(),m=model(activeChat);
  modal('新对话设置',chatFields(m,chatPreferences(m),false)+
  '<small>预算对整段对话生效。开始后如需变更设置，请开启新对话。</small>',a=>{chatSettings.set(key,{...chatSettings.get(key),...a});paint()})
 },
 chatHistory:()=>modal('历史对话',chatRows()),
 copyChat,askFirst:()=>sendChat(true),say:()=>sendChat(false),join:joinDraft
}

