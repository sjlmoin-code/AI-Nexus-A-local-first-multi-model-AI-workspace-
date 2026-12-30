'use strict';
// Only explicit editor state belongs here. Never scrape forms, API settings,
// private conversations, live floor messages or server responses.
const draftStore=(()=>{
 const saved=new Map(),versions=new Map(),blocked=new Set(),writing=new Map();
 const fields='question mode speeches rounds quality tokens budget timeout facts position reasons goal resources time_limit hypotheses memory_ids deliverable work_query background'.split(' ');
 const take=(obj,names)=>Object.fromEntries(names.filter(k=>Object.hasOwn(obj,k)).map(k=>[k,obj[k]]));
 const projectIds=()=>['local',...records('project').map(p=>p.id)];
 let epoch='',enabled=false,timer=0,booted=false,notice='',errorShown=false;
 const has=d=>d&&(hasDiscussionContent(d)||d.deliverable&&d.deliverable!=='text');
 function discussion(d){
  if(!has(d))return;
  return {...take(d,fields),seats:d.seats.map(s=>take(s,['model','role','side','blind','thinking'])),
    manual:customSpeechLimit.has(d),linked:fromHome.has(d)}
 }
 function collect(id){
  const out={},entry=homeInputs.get(id);
  if(entry?.text)out.home=take(entry,['text','id','multi','chosen','reselect']);
  const state=project===id?{draft,activeTeam}:parkedDiscussions.get(id);
  if(has(state?.draft))out.discussion=discussion(state.draft);
  const teams=[];
  for(const t of groupDrafts.values()){
   if(JSON.parse(t.key)[0]!==id||!has(t.draft))continue;
   if(t===state?.activeTeam)out.active=t.key;
   teams.push({route:t.key,ids:t.ids,mode:t.mode,proCount:t.proCount,discussion:discussion(t.draft)})
  }
  if(teams.length)out.teams=teams;
  const chats=[];
  for(const [path,text] of chatDrafts)if(text&&path.startsWith(id+'/'))chats.push([path.slice(id.length+1),text]);
  if(chats.length)out.chats=chats;
  const board=selections.get(id);
  if(board&&Object.values(board).some(list=>list.length))out.board=board;
  const graph=id===flowProject?{flow,flowSession}:flowProjects.get(id);
  if(graph?.flow&&(graph.flowSession.doc.recover||flowGraph(graph.flow)!==graph.flowSession.doc.baseline)){
   const doc=graph.flow;
   out.flow={...take(doc,['id','title','question','updated']),
    nodes:doc.nodes.map(n=>take(n,['id','type','text','model','models','sides','rounds','x','y'])),
    edges:doc.edges.map(edge=>take(edge,['from','to','when']))}
  }
  return Object.keys(out).length?JSON.stringify(out):''
 }
 function restoreProject(id,data){
  const owner=id==='local'?S.local:rec(id);
  const allowed=mid=>owner.models.includes(mid)&&S.models.some(m=>m.id===mid&&m.ready);
  const home=data.home;
  if(home?.text&&typeof home.text==='string'){
   const multi=(home.multi||[]).filter(allowed);
   homeInputs.set(id,{id:home.id,text:home.text,multi,chosen:!!home.chosen,
    reselect:!!home.reselect||!allowed(home.id)||multi.length!==(home.multi||[]).length})
  }
  function unpack(v){
   const d=blankDiscussion();
   if(!v)return d;
   if(!['chat','work','duel'].includes(v.mode)||!Array.isArray(v.seats)||v.seats.length>8)throw Error();
   Object.assign(d,take(v,fields));
   // Permission to execute automatically only lasts for the original session.
   d.auto_work=false;
   d.memory_ids=d.memory_ids.filter(mid=>rec(mid)?.project_id===id);
   d.seats=v.seats.map(s=>({...take(s,['role','side','blind','thinking']),model:allowed(s.model)?s.model:''}));
   if(v.manual)customSpeechLimit.add(d);else customSpeechLimit.delete(d);
   if(v.linked&&home?.text&&d.question===home.text)fromHome.set(d,{entry:homeInputs.get(id),text:home.text});
   return d
  }
  const state={draft:unpack(data.discussion),activeTeam:null};
  for(const t of data.teams||[]){
   const route=JSON.parse(t.route);
   if(route[0]!==id||!Array.isArray(t.ids))continue;
   const team={key:t.route,ids:t.ids.filter(allowed),mode:t.mode,proCount:t.proCount,draft:unpack(t.discussion)};
   groupDrafts.set(team.key,team);
   if(t.route===data.active)state.activeTeam=team
  }
  if(project===id)({draft,activeTeam}=state);
  else parkedDiscussions.set(id,state);
  for(const [path,text] of data.chats||[]){
   if(typeof text!=='string'||typeof path!=='string')continue;
   const valid=path.startsWith('new/')?allowed(path.slice(4)):S.jobs.some(j=>j.id===path&&j.kind==='chat'&&j.project===id);
   if(valid)chatDrafts.set(id+'/'+path,text)
  }
  if(data.board)selections.set(id,Object.fromEntries(['chat','work','pro','con'].map(k=>[k,data.board[k].filter(allowed)])));
  if(data.flow){
   const f=data.flow,source=f.id&&rec(f.id);
   if(!Array.isArray(f.nodes)||!Array.isArray(f.edges)||!f.nodes.every(n=>Object.hasOwn(nodeTypes,n.type)&&typeof n.id==='string'&&Number.isFinite(n.x)&&Number.isFinite(n.y)))throw Error();
   if(!source||source.kind!=='flow'||source.project_id!==id||source.updated!==f.updated)delete f.id;
   const restored={...f,project_id:id,kind:'flow'};
   flowProjects.set(id,{flow:restored,nodeStates:{},flowSession:{undo:[],redo:[],x:0,y:0,expanded:false,kind:'model',
    doc:{...flowDocument(restored),baseline:f.id?flowGraph(source):''}}})
  }
 }
 function restore(store){
  if(!store)return;
  enabled=store.enabled;epoch=store.epoch;
  let count=0;
  for(const id of projectIds()){
   const item=store.projects[id];
   versions.set(id,item?.revision||0);
   try{
    if(item?.unavailable)throw Error();
    if(item?.value){restoreProject(id,item.value);count++}
    saved.set(id,collect(id))
   }catch{blocked.add(id)}
  }
  booted=true;
  if(blocked.size)warn('部分草稿无法读取，已暂停覆盖。请检查 Windows 账户或清空草稿。');
  else if(count)toast('已恢复本机草稿，请在发送前核对模型和分工。')
 }
 function warn(msg){
  notice=msg;
  if(!errorShown){toast(msg);errorShown=true}
 }
 async function save(id,leaving){
  if(blocked.has(id)||!enabled)return;
  if(writing.has(id)){
   await writing.get(id);
   if(!writing.has(id)&&!blocked.has(id)&&enabled&&projectIds().includes(id))return save(id,leaving);
   return
  }
  const raw=collect(id);
  if(raw===(saved.get(id)||''))return;
  const b={action:'save',project:id,revision:versions.get(id)||0,epoch,value:raw?JSON.parse(raw):null};
  const job=(async()=>{
   try{
    const result=await api('drafts',b,leaving&&new Blob([raw]).size<62000);
    if(result.conflict){
     blocked.add(id);
     warn('其他窗口已更改草稿。请先复制未保存的内容，再刷新页面。');return
    }
    versions.set(id,result.revision);saved.set(id,raw);
    if(!blocked.size){notice='';errorShown=false}
   }catch{
    warn('草稿未能保存，请保持窗口打开并稍后重试。')
   }finally{writing.delete(id)}
  })();
  writing.set(id,job);await job
 }
 async function flush(leaving=false){
  clearTimeout(timer);
  if(!booted||!enabled)return;
  await Promise.all(projectIds().map(id=>save(id,leaving)))
 }
 function queue(){
  if(!booted||!enabled)return;
  clearTimeout(timer);timer=setTimeout(()=>flush(),250)
 }
 function options(x){
  if(!booted)return toast('请重启本地服务以启用草稿恢复。');
  modal('本机草稿',`<div class="stack">
   ${check('enabled','自动保存草稿',enabled)}
   <small>按项目恢复首页、普通对话、模型选择、讨论和工作流。隐私对话不保存，Work 恢复后需重新确认分工。</small>
   <small>草稿由当前 Windows 账户加密保护，随本机备份保留，不随迁移包导出。</small>
   ${notice?'<p class="gold">'+e(notice)+'</p>':''}
   ${enabled?check('clear','清空所有项目的草稿',false):''}
   ${currentField(x)}</div>`,async b=>{
    if(b.enabled===enabled&&!b.clear)return;
    const msg=b.enabled&&!enabled?'开启自动保存？当前窗口中的普通草稿将保存在本机。':'这会清空所有项目的草稿并刷新页面。已发送的对话和已保存的工作流会保留。确定继续？';
    if(!askUser(msg))return false;
    const result=await api('drafts',{action:'settings',epoch,enabled:b.enabled,confirmed:true,current:b.current});
    if(result.conflict)throw Error('其他窗口已更改草稿。请先复制未保存的内容，再刷新页面。');
    if(b.enabled&&!enabled){
     epoch=result.epoch;enabled=true;versions.clear();saved.clear();blocked.clear();notice='';errorShown=false;
     await flush();if(!notice)toast('已开启草稿自动保存')
    }else{
     enabled=false;location.reload()
    }
   })
 }
 for(const type of ['input','change','click','pointerup','drop','submit','keydown'])document.addEventListener(type,queue,true);
 window.addEventListener('pagehide',()=>flush(true));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)flush(true)});
 return {restore,flush,queue,options}
})();
