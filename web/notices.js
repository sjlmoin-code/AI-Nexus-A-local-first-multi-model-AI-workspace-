'use strict';
const noticeNames={'delivery-partial':'部分交付文件未生成。','delivery-error':'发言已完成，文件未生成。',meeting:'讨论已完成',debate:'讨论已完成',agent:'Work 任务已完成',workflow:'工作流已完成',engineering:'工程任务已完成',rollback:'回滚已完成',chat:'收到新回复',paused:'任务等待你处理',failed:'任务执行失败'};
const needsAttention=n=>n?.kind==='delivery-partial'||n?.kind==='delivery-error'||n?.kind==='paused'||n?.kind==='failed';
const noticeItems=()=>S.notifications?.items||[];
const noticePrefs=()=>S.notifications?.prefs||{message:true,sound:true,chat:false};
const noticeTitle=n=>n.kind==='meeting'&&noticeJob(n)?.mode==='work'?noticeNames.agent:noticeNames[n.kind]||'任务已完成';
const noticeJob=n=>S.jobs.find(j=>j.id===n.job);
const unreadNotices=()=>noticeItems().filter(n=>!n.read);
let noticeCursor=null,popTimer,waitingNotices=[];

function noticeBell(){
 const count=unreadNotices().length;
 const label=count?`消息中心，${count} 条未读提醒`:'消息中心';
 return `<button type="button" class="bare notice-bell" data-a="notices" title="${label}" aria-label="${label}">
 ${icon('bell')}<span id="notice-count" ${count?'':'hidden'}>${count||''}</span></button>`
}
function noticesList(){
 const items=noticeItems();
 if(!items.length)return empty('暂无任务提醒','bell');
 return items.map(n=>{
   const job=noticeJob(n),where=job?.project==='local'?'个人空间':rec(job?.project)?.name;
   return `<article class="notice-row ${n.read?'':'unread'}" data-job="${e(n.job)}">
   <i class="notice-dot" aria-label="${n.read?'已读':'未读'}"></i>
   <div><strong>${e(noticeTitle(n))}</strong>
   <p>${e(job?.question?.slice(0,100)||'任务记录不可用')}</p>
   <small>${e([where,n.stamp.replace('T',' ')].filter(Boolean).join(' · '))}</small></div>
   ${job?btn('noticeOpen','查看','arrow-up-right','bare',n.id):''}</article>`
 }).join('')
}
function refreshCenter(){
 const list=$('#notice-list');
 if(!list)return;
 const hash=noticeItems().map(n=>n.id+':'+n.read).join(',');
 if(list.dataset.hash!==hash){
   list.dataset.hash=hash;
   list.innerHTML=noticesList();lucide.createIcons({root:list})
 }
 const all=dlg.querySelector('[data-a=readAll]');
 all.disabled=!unreadNotices().length;
 all.dataset.disabled=String(all.disabled)
}
function notices(){
 hideNotice();
 waitingNotices=[];
 modal('消息中心',`<div class="row">${btn('readAll','全部已读','check-check','bare')}<div class="space"></div>${btn('noticeSettings','完成提醒','settings-2')}</div>
 <div id="notice-list"></div><small>显示最近 50 条提醒，删除任务后相应提醒也会移除。</small>`);
 refreshCenter()
}
function hideNotice(){
 clearTimeout(popTimer);
 const pop=$('#notice-pop');
 pop.replaceChildren();pop.hidden=true;delete pop.dataset.id
}
function showPending(){
 if(dlg.open||!waitingNotices.length||!noticePrefs().message)return;
 const entries=waitingNotices.splice(0);
 const latest=entries[entries.length-1],pop=$('#notice-pop'),batch=entries.length>1;
 hideNotice();
 pop.dataset.id=String(latest.id);
 const alert=entries.some(needsAttention);
 pop.innerHTML=`<span class="notice-success ${alert?'notice-attention':''}">${icon(alert?'circle-alert':'circle-check')}</span>
 <div><strong>${batch?entries.length+' 条新提醒':e(noticeTitle(latest))}</strong>
 <small>${batch?'打开消息中心查看全部结果':e(latest.stamp.slice(11,16))+' · '+tr(alert?'查看任务详情':'结果已保存到本机')}</small></div>
 ${batch?btn('notices','查看','','bare'):btn('noticeOpen','查看','','bare',latest.id)}
 ${btn('dismissNotice','','x','bare','','关闭提醒')}`;
 pop.hidden=false;
 lucide.createIcons({root:pop});
 popTimer=setTimeout(hideNotice,8500)
}
dlg.addEventListener('close',showPending);

const desktopKey='nexus.desktopAlerts';
function desktopAllowed(){
 return 'Notification' in window&&window.isSecureContext&&Notification.permission==='granted'
}
function desktopEnabled(){
 try{return desktopAllowed()&&localStorage.getItem(desktopKey)==='on'}catch{return false}
}
function desktopAlert(n,preview=false){
 if(!desktopAllowed())return;
 // Do not expose questions, model names or project names on the lock screen.
 const alert=new Notification('AI Nexus · '+tr(preview?'提醒示例':noticeTitle(n)),{
   body:tr(preview?'这是一条桌面通知预览。':needsAttention(n)?'查看任务详情':'返回工作台查看结果。'),tag:'nexus-'+(preview?'preview':n.id),silent:true
 });
 alert.onclick=()=>{
   alert.close();window.focus();
   if(!preview&&!dlg.open)noticeOpen(n.id).catch(ex=>toast(ex.message))
 }
}
function syncNotices(){
 const items=noticeItems(),newest=items[0]?.id||0;
 // The first snapshot is a baseline, including after a service or browser restart.
 const fresh=noticeCursor===null?[]:items.filter(n=>n.id>noticeCursor&&!n.read).reverse();
 noticeCursor=Math.max(noticeCursor||0,newest);
 const pop=$('#notice-pop');
 if(!pop.hidden&&(!noticePrefs().message||!items.some(n=>!n.read&&n.id===Number(pop.dataset.id))))hideNotice();
 waitingNotices=waitingNotices.filter(n=>items.some(x=>x.id===n.id&&!x.read));
 refreshCenter();
 if(!noticePrefs().message){waitingNotices=[];return}
 if(fresh.length&&desktopEnabled()){
   try{desktopAlert(fresh[fresh.length-1])}catch{/* The in-app notification remains available. */}
 }
 if(!$('#notice-list'))waitingNotices.push(...fresh);
 showPending()
}
async function noticeOpen(value){
 const id=Number(value),item=noticeItems().find(n=>n.id===id),job=item&&noticeJob(item);
 if(!job){hideNotice();await reload();return toast('找不到这条任务记录。')}
 if(job.project!==project){
   if(!askUser('这条结果属于另一个项目。切换项目并打开结果？'))return;
   changeDraftProject(job.project);refreshTop()
 }
 if(dlg.open)closeDialog();
 hideNotice();
 if(!item.read)await api('notifications-read',{id});
 await reload();
 if(!S.jobs.some(j=>j.id===job.id))return toast('这条任务记录已移除。');
 await openTask(job.id)
}
async function readAllNotices(){
 const through=noticeItems()[0]?.id;
 if(!through)return;
 await api('notifications-read',{through});
 await reload()
}
function settingsNoticeCard(){
 const p=noticePrefs();
 const selected=[p.message?'站内消息':'',p.sound?(p.seconds!=null?'自定义提示音':'提示音'):'',
   p.message&&desktopEnabled()?'桌面通知':'',p.attention&&(p.message||p.sound)?'待处理或失败时提醒':''].filter(Boolean);
 return `<section class="card stack"><div class="row"><h3 class="row">${icon('bell')}完成提醒</h3><div class="space"></div>
 ${btn('noticeSettings','设置提醒','sliders-horizontal')}</div>
 <div class="row">${selected.length?selected.map(x=>badge(x,'green')).join(''):badge('已关闭')}</div>
 <small>讨论、Work、工作流和工程任务完成后提醒你。<span>${p.chat&&(p.message||p.sound)?'单聊收到回复也会提醒。':''}</span></small></section>`
}
function noticeOption(key,name,hint,ico,on){
 return `<label class="notice-option">${icon(ico)}<span><b>${name}</b><small>${hint}</small></span>
 <input type="checkbox" name="${key}" ${on?'checked':''}></label>`
}
async function decodeNoticeFile(file){
 if(!file.size||file.size>12*1024*1024)throw Error('请选择不超过 12 MB 的音频。');
 const rate=24000;
 let clip;
 try{
   const decoder=new OfflineAudioContext(1,1,rate);
   clip=await decoder.decodeAudioData(await file.arrayBuffer());
 }catch{throw Error('无法读取音频，请换用 MP3 或 WAV 文件。')}
 const count=Math.min(clip.length,rate*10),cut=count<clip.length;
 const mono=new Float32Array(count),pcm=new DataView(new ArrayBuffer(2*count));
 for(let channel=0;channel<clip.numberOfChannels;channel++){
   const samples=clip.getChannelData(channel);
   for(let i=0;i<count;i++)mono[i]+=samples[i]/clip.numberOfChannels
 }
 // Fade the last 25 ms only when cutting, to avoid a click.
 for(let i=0;i<count;i++){
   const gain=cut?Math.min(1,(count-i-1)/(rate*.025)):1;
   pcm.setInt16(2*i,Math.round(Math.max(-1,Math.min(1,mono[i]))*32767*gain),true)
 }
 const bytes=new Uint8Array(pcm.buffer);
 let raw='';
 for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {pcm:btoa(raw),seconds:count/rate,cut}
}
function noticeSettings(){
 const p=noticePrefs(),canUseDesktop='Notification' in window&&window.isSecureContext;
 let pending={},processing=false;
 const form=`<small>适用于讨论、Work、工作流、工程任务和回滚。手动暂停或取消时不会提醒。</small>
 <div class="notice-options">
 ${noticeOption('message','站内消息','在右上角弹出提示，并保存到铃铛里的消息中心。','message-square',p.message)}
 ${noticeOption('desktop','同时显示桌面通知',canUseDesktop?'仅在当前浏览器生效，需要允许通知并保持工作台窗口打开。':'当前浏览器不支持桌面通知。','monitor',desktopEnabled())}
 ${noticeOption('sound','完成提示音','本机服务播放所选提示音，音量跟随系统。','volume-2',p.sound)}
 <section class="chime-picker">
 <div class="row"><strong id="chime-name"></strong><small id="chime-duration" translate="no"></small></div>
 <div class="row tight">
 <input type="file" id="chime-file" hidden accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac">
 <button type="button" id="chime-import">${icon('folder-open')}导入音频</button>
 <button type="button" id="chime-play">${icon('play')}试听</button>
 <button type="button" id="chime-reset" class="bare">恢复系统提示音</button>
 </div>
 <small>MP3、WAV 等，最多 12 MB。仅在本机保存前 10 秒，保存设置后生效。</small>
 <small id="chime-status" role="status"></small></section>
 ${noticeOption('attention','待处理或失败时提醒','任务自动暂停等待处理，或执行失败时，也按上述方式提醒。','circle-alert',p.attention)}
 ${noticeOption('chat','包括单聊回复','每次收到单聊回复，也使用上面选中的方式提醒。','messages-square',p.chat)}
 </div><div id="notice-sample" role="status" hidden></div>
 <div class="row">${btn('testNotice','测试提醒','bell-ring')}<small>测试不会调用模型或生成任务。</small></div>`;
 modal('完成提醒',form,async a=>{
   if(processing)return false;
   const desktop=a.message&&a.desktop;
   if(desktop&&!desktopAllowed()){toast('未获得桌面通知权限，请重新勾选或在浏览器中允许通知。');return false}
   const prefs=await api('notifications',{message:a.message,sound:a.sound,chat:a.chat,attention:a.attention,...pending});
   let saved='完成提醒设置已保存';
   try{localStorage.setItem(desktopKey,desktop?'on':'off')}catch{if(desktop)saved='其他设置已保存，当前浏览器无法保存桌面通知设置。'}
   S.notifications.prefs=prefs;
   if(!a.message){hideNotice();waitingNotices=[]}
   if(page==='settings')paint();
   toast(saved)
 },'保存设置');
 const {message,desktop,sound,chat,attention}=dlg.querySelector('form').elements;
 const input=$('#chime-file'),label=$('#chime-name'),duration=$('#chime-duration'),status=$('#chime-status');
 const play=$('#chime-play'),reset=$('#chime-reset'),pick=$('#chime-import');
 const test=dlg.querySelector('[data-a=testNotice]'),save=dlg.querySelector('button.primary');
 function describe(seconds,name){
   label.textContent=name|| (seconds!=null?'自定义提示音':'Windows 系统提示音');
   label.translate=!name;
   duration.textContent=seconds==null?'':seconds.toFixed(2)+' s';
   reset.disabled=seconds==null
 }
 describe(p.seconds);
 pick.onclick=()=>input.click();
 reset.onclick=()=>{
   pending={pcm:null};describe(null);status.textContent='';update()
 };
 input.onchange=async()=>{
   const file=input.files[0];if(!file)return;
   input.value='';
   const wasDisabled=reset.disabled;
   processing=pick.disabled=play.disabled=reset.disabled=test.disabled=save.disabled=true;
   status.textContent='正在读取音频…';
   try{
     const clip=await decodeNoticeFile(file);
     if(!input.isConnected)return;
     pending={pcm:clip.pcm};describe(clip.seconds,file.name);
     sound.checked=true;update();
     status.textContent=clip.cut?'已截取前 10 秒。':''
   }catch(err){reset.disabled=wasDisabled;status.textContent=err.message}
   finally{processing=pick.disabled=play.disabled=test.disabled=save.disabled=false}
 };
 dlg.querySelector('form').previewChime=()=>api('notifications-test',pending);
 play.onclick=async()=>{
   play.disabled=true;
   try{await play.form.previewChime();if(play.isConnected)toast('已请求播放提示音')}
   catch(err){if(play.isConnected)toast(err.message)}
   finally{play.disabled=false}
 };
 function update(){
   desktop.disabled=!message.checked||!canUseDesktop;
   chat.disabled=attention.disabled=!message.checked&&!sound.checked;
   $('#notice-sample').hidden=true
 }
 message.onchange=sound.onchange=chat.onchange=attention.onchange=update;
 desktop.onchange=async()=>{
   if(!desktop.checked)return;
   try{
     if(Notification.permission==='default')await Notification.requestPermission()
   }catch{}
   if(!desktopAllowed()){
     desktop.checked=false;
     toast('未获得通知权限。可在浏览器的网站权限中允许通知，站内提醒仍可使用。')
   }
 };
 update()
}
async function testNotice(){
 const {message,desktop,sound}=dlg.querySelector('form').elements;
 const sample=$('#notice-sample');
 const lines=[];
 if(message.checked){
   lines.push('示例 · 工作流已完成');
   if(desktop.checked&&desktopAllowed()){
     try{desktopAlert(null,true)}catch{lines.push('桌面通知不可用')}
   }
 }
 if(sound.checked){
   try{await sound.form.previewChime();lines.push('已请求播放提示音')}catch(err){lines.push(err.message)}
 }
 sample.textContent=lines.map(tr).join('　')||'没有选中提醒方式，保存后将关闭完成提醒。';
 sample.hidden=false
}
const noticeActions={notices,noticeOpen,noticeSettings,readAll:readAllNotices,dismissNotice:hideNotice,testNotice};

