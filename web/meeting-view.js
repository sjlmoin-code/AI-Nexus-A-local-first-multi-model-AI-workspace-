'use strict';

// Keep the room mounted across task polls. Unsaved edits never leave this tab.
const {meetingView,meetingStream,meetingActions,meetingPlain}=(()=>{
 const drafts=new Map(),painted=new WeakMap();
 const phases={chat:'Chat',duel:'辩论',assignment:'分工',approval:'核对分工',work:'执行中',done:'已完成'};
 const stages={chat:'Chat',duel:'辩论',assignment:'分工',work:'工作成果',user:'公开补充'};
 const stageName=x=>x.interrupted?'插话':stages[x.stage]||'';
 const sideName={pro:'正方',con:'反方'};
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let room,timer;
 function followEnabled(){
  try{return localStorage.getItem('nexus.follow')!=='0'}catch{return true}
 }
 function move(el,top){
  el.scrollTop=top;
  if(!room.restore)room.draft.scroll.set(el.dataset.track,el.scrollTop)
 }
 function focusRow(row){
  if(room.mode==='duel')return;
  const parent=row.parentElement;
  const bounds=parent.getBoundingClientRect(),item=row.getBoundingClientRect();
  if(item.top<bounds.top)move(parent,parent.scrollTop+item.top-bounds.top);
  else if(item.bottom>bounds.bottom)move(parent,parent.scrollTop+item.bottom-bounds.bottom)
 }
 function jump(t){
  room.draft.detached=false;
  const last=t.state.history?.findLast(r=>r.seat);
  const active=[...room.channels].find(c=>c.active?.typing&&c.el.isConnected)||
   [...room.channels].find(c=>c.active?.row?.id===last?.id&&c.el.isConnected);
  if(active){
   const box=active.el.parentElement;
   move(box,box.scrollHeight);focusRow(box.closest('article'))
  }
  room.el.querySelector('.meeting-jump').hidden=true
 }
 function elapsed(t){
  const now=['queued','running'].includes(t.status)?Date.now():Date.parse(t.updated);
  const sec=Math.max(0,Math.floor((now-Date.parse(t.created))/1000));
  return Number.isFinite(sec)?[Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':'):'—'
 }
 function patch(el,html){
  if(painted.get(el)===html&&(!html||el.childNodes.length))return;
  el.innerHTML=html;painted.set(el,html)
 }
 function plain(value,duel){
  let text=String(value||'');
  if(!duel)return text;
  // Do not flash the machine-readable final line, even if split between deltas.
  text=text.replace(/\[\[SIDE:(?:pro|con)\]\]/gi,'').trimEnd();
  const cut=text.lastIndexOf('[['),tail=text.slice(cut).toLowerCase();
  if(cut!==-1&&['[[side:pro]]','[[side:con]]'].some(tag=>tag.startsWith(tail)))return text.slice(0,cut).trimEnd();
  return text.endsWith('[')?text.slice(0,-1).trimEnd():text
 }
 const member=(t,seat)=>{
  const m=speakerProfile(t,seat.model),bind=t.spec.bindings?.[seat.model];
  return Array.isArray(bind)?{...m,type:bind[0],model:bind[1],managed:false}:m
 };
 function identity(t,seat){
  const m=member(t,seat);
  const name=m.name||seat.model;
  return `<div class="meeting-name">${modelMark(m)}<div>
    <strong title="${e(name)}" translate="no">${e(name)}</strong>
    <small>${e(seat.id)}${seat.role?' · <span translate="no">'+e(seat.role)+'</span>':''}</small></div></div>`
 }
 function getDraft(id){
  if(!drafts.has(id))drafts.set(id,{scroll:new Map(),assignments:new Map()});
  return drafts.get(id)
 }
 function mount(t,seats,mode){
  const work=mode==='work',duel=mode==='duel',draft=getDraft(t.id);
  const count=seats.length;
  layout(`<section id="meeting" data-mode="${mode}" data-size="${count>5?'many':count>3?'medium':'few'}" style="--seats:${count||1}">
   <div class="meeting-head">
    <div class="meeting-title"><h2 translate="no" title="${e(t.question)}">${e(t.question)}</h2>
     <div class="meeting-stats"></div></div>
    <button class="meeting-jump" type="button" data-a="meetingLatest" hidden aria-label="回到最新发言" title="回到最新发言">${icon('arrow-down')}<span>回到最新发言</span></button>
    <div class="meeting-tools"></div>
    <button type="button" class="bare meeting-more" data-a="meetingHistory" aria-label="发言记录" title="发言记录">${icon('ellipsis')}</button>
   </div>
   <div class="meeting-progress" role="progressbar" aria-label="进度"><div></div></div>
   <div class="meeting-note" hidden></div>
   <div class="meeting-stage" data-track="stage">
    <section class="meeting-chat">
     ${duel?'<div class="meeting-sides"><b>正方</b><b>反方</b></div>':work?'<h3>Chat</h3>':''}
     <div class="meeting-rows" data-track="rows">${seats.map(s=>`<article class="meeting-row" data-seat="${e(s.id)}">
      ${identity(t,s)}
      <div class="meeting-bubble" data-track="talk-${e(s.id)}">
       <button type="button" class="meeting-earlier" data-a="meetingSeatHistory" data-v="${e(t.id)}" title="查看该席发言记录" aria-label="查看该席发言记录" hidden>…</button>
       <small class="meeting-private" hidden>限本组</small><div class="meeting-words"></div>
      </div>
     </article>`).join('')}</div>
     <div id="my-seat"></div>
    </section>
    ${work?`<section class="meeting-work">
     <div class="meeting-work-head"><h3>工作内容</h3><div class="meeting-approval"></div></div>
     <div class="meeting-cards" data-track="cards">${seats.map(s=>`<article class="meeting-card" data-seat="${e(s.id)}">
       <div class="meeting-card-head">${identity(t,s)}<small class="meeting-card-state"></small></div>
       <div class="meeting-task"></div>
     </article>`).join('')}</div></section>`:''}
   </div>
  </section>`);
  const el=$('#meeting');
  const views=seats.map((s,i)=>({
   id:s.id,row:el.querySelectorAll('.meeting-row')[i],card:el.querySelectorAll('.meeting-card')[i]
  }));
  el.addEventListener('scroll',ev=>{
   const key=ev.target.dataset?.track;
   if(!key)return;
   const top=ev.target.scrollTop,previous=draft.scroll.get(key)||0;
   if(!draft.scroll.has(key)){draft.scroll.set(key,top);return}
   const up=top<previous&&ev.target.scrollHeight-ev.target.clientHeight-top>2;
   if((key==='rows'||key==='cards'||up)&&Math.abs(top-previous)>1){
    draft.detached=true;
    el.querySelector('.meeting-jump').hidden=false
   }
   draft.scroll.set(key,top)
  },true);
  return {el,id:t.id,mode,views,draft,channels:new Set(),restore:true,
   replay:!draft.seen&&(t.status==='running'||t.status==='queued'||Date.now()-Date.parse(t.updated)<15000)}
 }
 // Each seat has its own playback cursor. A final history row replaces the
 // corresponding stream in place, so a fast complete response still types out.
 function feed(view,key,el,rows,stream,idle){
  let c=view[key];
  if(!c||c.el!==el||rows.length<c.seen){
   if(c)room.channels.delete(c);
   c=view[key]={el,queue:[],seen:0,initial:true,view,voice:key==='voice'};
   room.channels.add(c)
  }
  const duel=room.mode==='duel';
  const arrived=rows.slice(c.seen);c.seen=rows.length;
  const replay=room.replay&&(!c.voice||!T.floor?.seat||T.floor.seat===view.id&&T.floor.seq===T.state.count);
  if(c.initial&&arrived.length>1)arrived.splice(0,arrived.length-1);
  for(const row of arrived){
   const text=plain(row.text,duel);
   const last=c.queue.at(-1);
   if(last?.live&&text.startsWith(last.text.slice(0,last.offset))){
    Object.assign(last,{text,live:false,row})
   }else{
    if(last?.live)c.queue.pop();
    c.queue.push({text,row,offset:c.initial&&!replay?text.length:0})
   }
  }
  if(stream){
   const text=plain(stream.text,duel),last=c.queue.at(-1);
   if(last?.live)last.text=text;
   else c.queue.push({text,live:true,offset:0})
  }else if(c.queue.at(-1)?.live&&T.status!=='running'){
   // A stopped or failed call must not be presented as a completed answer.
   c.queue.pop()
  }
  if(c.queue.length>3)c.queue.splice(1,c.queue.length-3);
  c.initial=false;
  if(!c.queue.length){
   c.active=null;
   el.classList.remove('typing');el.removeAttribute('translate');
   el.closest('article').classList.remove('is-speaking');
   el.closest('article').querySelector('.live-actions')?.remove();
   el.parentElement.querySelector('.meeting-private').hidden=true;
   if(c.voice)el.parentElement.querySelector('.meeting-earlier').hidden=true;
   patch(el,'<small class="meeting-muted">'+e(idle)+'</small>')
  }
 }
 function earlier(c){
  if(!c.voice||!c.active)return;
  const box=c.el.parentElement,button=box.querySelector('.meeting-earlier');
  const long=box.scrollHeight>box.clientHeight+1||c.active.offset>260;
  button.hidden=!(long||c.seen>1||c.seen&&c.active.live)
 }
 window.addEventListener('resize',()=>{
  if(room?.el.isConnected)for(const c of room.channels)earlier(c)
 });
 function tick(){
  clearTimeout(timer);
  if(!room?.el.isConnected||room.id!==current)return;
  const floor=T?.floor||{},held=floorHeld()||floor.phase==='typing';
  let more=false,format=false,delay=30;
  for(const c of room.channels){
   if(!c.el.isConnected){room.channels.delete(c);continue}
   if(!c.queue.length)continue;
   if(c.voice&&held&&(!floor.seat||floor.seat===c.view.id)){
    c.queue[0].clock=performance.now();more=true;continue
   }
   if(outputControl.instant())c.queue.splice(0,c.queue.length-1);
   const item=c.queue[0],el=c.el,box=el.parentElement;
   const first=c.active!==item;
   if(first){
    c.active=item;painted.delete(el);el.setAttribute('translate','no');
    if(!room.draft.detached&&!room.restore)move(box,0);
   }
   const mark=box.querySelector('.meeting-private');
   if(mark)mark.hidden=!item.row?.private;
   const n=item.text.length;
   const before=item.offset;
   if(before<n){delay=16;outputControl.advance(item)}
   const typing=item.live||item.offset<n;
   const changed=first||before!==item.offset||item.typing!==!!typing;
   if(changed){
    const live=item.live||item.typing||item.offset<n||floor.seat===c.view.id&&floor.seq===T.state.count&&floor.phase!=='idle';
    const follow=live&&followEnabled()&&!room.draft.detached;
    item.typing=!!typing;
    el.classList.toggle('typing',!!typing);
    el.closest('article').classList.toggle('is-speaking',!!typing);
    if(typing)el.textContent=item.text.slice(0,item.offset);
    else{
     el.innerHTML='<div class="markdown">'+markdown(item.text)+'</div>';
     format=true
    }
    earlier(c);
    const article=el.closest('article');
    if(typing)article.querySelector('.live-actions')?.remove();
    else actionBar(article,T,item.row);
    if(follow){
     move(box,box.scrollHeight);
     if(first)focusRow(article)
    }else if(live)room.el.querySelector('.meeting-jump').hidden=false
   }
   if(c.voice&&!typing&&c.queue.length===1){
    if(room.mode==='duel')position(c.view,c.view.side);
    if(!held&&floor.ready!==false&&floor.seat===c.view.id&&['display','return'].includes(floor.phase)&&
       floor.seq===T.state.count&&item.row?.id===T.state.history.findLast(x=>x.stage==='chat'||x.stage==='duel')?.id){
     floorDelivered(floor.seat,floor.seq)
    }
   }
   if(item.offset<n)more=true;
   else if(!item.live&&c.queue.length>1){c.queue.shift();more=true}
  }
  if(format)polish();
  if(more)timer=setTimeout(tick,held?60:delay)
 }
 function position(view,side){
  if(!side||view.row.dataset.side===side)return;
  view.row.dataset.side=side;
  if(room.board)arrangeDuel()
 }
 function arrangeDuel(){
  const {board,views,pair}=room;
  for(const side of ['pro','con']){
   const team=views.filter(v=>v.row.dataset.side===side);
   team.forEach((v,i)=>{
    const n=team.length,half=Math.ceil(n/2);
    const spacing=Math.min(24,41/half);
    const y=i<half?50-(half-i)*spacing:50+(i-half+1)*spacing;
    v.row.style.setProperty('--home',y+'%');
    v.row.classList.toggle('on-stage',pair[side]===v.id)
   })
  }
  board.classList.toggle('crowded',['pro','con'].some(side=>views.filter(v=>v.row.dataset.side===side).length>4))
 }
 function duelStage(t){
  const s=t.state;
  if(!room.board){
   room.board=room.el.querySelector('.meeting-rows');
   room.pair={};
   for(const v of room.views){
    const name=v.row.querySelector('.meeting-name');
    name.dataset.a='meetingSeatHistory';
    name.setAttribute('role','button');name.tabIndex=0;
    name.title=name.textContent.trim()+' · '+tr('查看该席发言记录');
    name.onkeydown=ev=>{if(['Enter',' '].includes(ev.key)){ev.preventDefault();name.click()}};
    v.row.querySelector('.meeting-bubble').dataset.owner=v.id+' · '+name.querySelector('strong').textContent
   }
   arrangeDuel();
   room.board.getBoundingClientRect()
  }
  const pair={...s.duel_pair};
  if(!s.duel_pair)for(const x of s.history||[])if(x.stage==='duel')pair[x.side]=x.seat;
  room.pair=pair;
  for(const v of room.views){
   const row=v.row,side=pair.pro===v.id?'pro':pair.con===v.id?'con':'';
   if(row.dataset.podium!==side){
    row.dataset.podium=side;
    if(side&&!reduced.matches){
     row.querySelector('.meeting-bubble').animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:320,easing:'ease-out'})
    }
   }
   const pending=s.duel_turn>s.count&&pair[s.count%2?'con':'pro']===v.id;
   row.classList.toggle('awaiting-turn',pending&&!Object.values(streams).some(x=>x.seat===v.id&&x.text))
  }
  arrangeDuel()
 }
 function workCard(t,view,history,live,approval){
  const s=t.state,id=view.id,card=view.card,task=card.querySelector('.meeting-task');
  const assignments=history.filter(x=>x.stage==='assignment'),outputs=history.filter(x=>x.stage==='work');
  const route=t.spec.tool_plan?.routes[id];
  if(route){
   let tag=card.querySelector('.assigned-tools');
   if(!tag){tag=document.createElement('div');tag.className='assigned-tools';task.before(tag)}
   patch(tag,routeTags(route));
   if(!route.task){
    patch(card.querySelector('.meeting-card-state'),tr('仅讨论'));
    patch(task,'');return
   }
  }
  const plan=s.assignments?.[id]||assignments.at(-1)?.text||'';
  const execution=s.approved||s.phase==='work'||outputs.length;
  patch(card.querySelector('.meeting-card-state'),outputs.length>=(route?.tasks?.length||1)?'已完成':approval?'核对分工':execution?'执行中':assignments.length?'已分工':'等待分工');
  if(approval){
   const draft=room.draft;
   if(draft.token!==s.confirm.token){draft.token=s.confirm.token;draft.assignments.clear()}
   if(view.confirmed===s.confirm.token)return;
   view.confirmed=s.confirm.token;
   task.innerHTML=`<textarea data-assignment="${e(id)}" data-track="assign-${e(id)}" aria-label="工作内容" rows="4" required maxlength="8000"></textarea>`;
   const edit=task.querySelector('textarea');
   edit.value=draft.assignments.get(id)??plan;
   edit.oninput=()=>{draft.assignments.set(id,edit.value);edit.setCustomValidity('')};
   card.classList.remove('is-speaking');
   card.querySelector('.live-actions')?.remove();
   return
  }
  delete view.confirmed;
  const show=execution?'work':'assignment';
  if(task.dataset.stage!==show||!task.querySelector('.meeting-words')){
   task.dataset.stage=show;
   task.innerHTML=`${execution?'<details><summary>分工</summary><div translate="no" class="meeting-plan"></div></details>':''}
    <div class="meeting-output" data-track="output-${e(id)}"><small class="meeting-private" hidden>限本组</small><div class="meeting-words"></div></div>`
  }
  if(execution)patch(task.querySelector('.meeting-plan'),e(plan));
  feed(view,'work',task.querySelector('.meeting-words'),execution?outputs:assignments,
   s.phase===show?live:null,execution?'等待响应…':'等待分工')
 }
 function header(t){
  const s=t.state,act=['running','queued'].includes(t.status),finished=t.status==='completed',ended=finished||t.status==='cancelled';
  const root=room.el,duel=room.mode==='duel',access=s.confirm?.kind==='access'&&t.status==='paused',approval=!access&&!!s.confirm&&room.mode==='work'&&!s.approved&&t.status==='paused';
  root.dataset.stage=s.phase||'';
  const turn=t.floor?.phase;
  const currentPhase=turn==='required'?'轮到你发言':turn==='typing'?'正在输入':phases[s.phase];
  const seats=s.seats||t.spec.seats;
  const speaking=act&&['speaking','display','return'].includes(turn)&&seats.find(x=>x.id===t.floor.seat);
  const pending=(s.requested||[]).filter(x=>x!==speaking?.id||t.floor?.seq===s.count);
  if(duel){
   const side=group=>seats.filter(x=>x.side===group).map(x=>x.id).join(' · ')||'—';
   patch(root.querySelector('.meeting-sides'),['pro','con'].map(group=>`<b><span>${sideName[group]}</span><span translate="no">${e(side(group))}</span></b>`).join(''))
  }
  const count=duel?`<span>回合</span> ${+s.round||0} / ${+t.spec.rounds||0}`:`<span>发言</span> ${+s.count||0} / ${+t.spec.speeches||0}`;
  const progress=Math.max(0,Math.min(100,+t.progress||0));
  const mode=duel?'辩论':room.mode==='work'?'Work':'Chat';
  patch(root.querySelector('.meeting-stats'),`<b>${mode}</b>${stateTag(t.status)}<small>${count} · ${progress}%</small>
   <small title="自创建起的时间"><span>用时</span> ${elapsed(t)}</small>
   ${speaking?'<small class="live-speaker mint"><span>正在发言</span> <b translate="no">'+e(speaking.id+' · '+member(t,speaking).name)+'</b></small>':''}
   ${pending.length?'<small><span>'+(['chat','duel'].includes(s.phase)&&!ended?'待回复':'未回复')+'</span> '+pending.map(x=>'@'+e(x)).join(' ')+'</small>':''}
   ${currentPhase&&currentPhase!==mode&&!ended?'<small class="mint">'+e(currentPhase)+'</small>':''}`);
  patch(root.querySelector('.meeting-tools'),
   (finished?btn('outcomes',t.result?.delivery?.items?'交付成果':'讨论成果','notebook-tabs','primary',t.id)+workDeliveryLink(t):btn('outputControl','输出控制','sliders-horizontal','bare'))+
   (act?btn('pause','暂停','pause','bare'):!ended&&!approval&&!access?btn('resume',t.status==='failed'?'重试':'恢复','play'):'')+
   (!ended?btn('cancel','取消任务','square','bare'):''));
  const bar=root.querySelector('.meeting-progress');
  bar.setAttribute('aria-valuenow',progress);
  bar.firstElementChild.style.width=progress+'%';
  const note=root.querySelector('.meeting-note');
  note.hidden=!t.error&&!approval&&!access;
  patch(note,access?accessPanel(t):e(t.error||(approval?s.confirm.message:''))+
   (approval&&s.confirm.required?.length?'<b> · '+e(tr('需确认'))+' '+e(s.confirm.required.join(' / '))+'</b>':''));
  if(room.mode==='work'){
   patch(root.querySelector('.meeting-approval'),approval?btn('meetingApprove','全部执行','play','primary',t.id):'')
  }
  const summary=t.result?.summary,reason=t.result?.delivery?.items||t.result?.delivery?.ready===false?summary:s.reason||t.result?.reason;
  patch(foot,`<div class="meeting-end">
    ${btn('page','讨论记录','arrow-left','bare','list')}
    ${reason?'<span class="meeting-reason">'+e(reason)+'</span>':''}
    <div class="space"></div>
    ${finished?btn('meetingExport','导出全文','download','',t.id):''}
    ${finished&&summary?btn('meetingResult','查看结果','file-text','primary',t.id):''}
    ${finished?btn('rate','评价本次任务','star','bare',t.id):''}
   </div>`);
  return approval
 }
 function update(t){
  if(!t||t.kind!=='meeting'||t.id!==current)return;
  const s=t.state,mode=s.mode||t.spec.mode,seats=s.seats?.length?s.seats:t.spec.seats||[];
  if(!room?.el.isConnected||room.id!==t.id||room.mode!==mode||room.views.length!==seats.length){
   room=mount(t,seats,mode)
  }
  const approval=header(t);
  renderFloor(t);
  const latest=room.el.querySelector('.my-latest');
  if(latest&&!latest.hidden){
   const mine=t.floor?.posts?.at(-1)||s.history?.findLast(x=>x.stage==='user');
   actionBar(latest.parentElement,t,mine)
  }
  const h=s.history||[];
  const spoken=['completed','cancelled'].includes(t.status)||['work','assignment','approval','done'].includes(s.phase);
  for(const view of room.views){
   const seat=seats.find(x=>x.id===view.id);
   const rows=h.filter(x=>x.seat===view.id),live=Object.values(streams).find(x=>x.seat===view.id);
   const talk=rows.filter(x=>x.stage==='chat'||x.stage==='duel');
   const last=talk.at(-1);
   if(mode==='duel'&&!view.row.dataset.side)position(view,last?.side||seat.side);
   view.side=last?.new_side||seat.side;
   const saved=t.floor?.seat===view.id&&t.floor.seq===s.count&&t.floor.ready;
   const talking=live&&!saved&&(!s.phase||s.phase==='chat'||s.phase==='duel');
   if(!view.voice||!floorHeld()||t.floor?.seat!==view.id)
    feed(view,'voice',view.row.querySelector('.meeting-words'),talk,talking?live:null,spoken?'本次未发言':'等待发言');
   view.row.classList.toggle('has-floor',!!talking||t.floor?.seat===view.id&&['display','speaking','return'].includes(t.floor.phase));
   if(view.card)workCard(t,view,rows,live,approval)
  }
  if(mode==='duel')duelStage(t);
  tick();
  if(room.restore){
   room.draft.seen=true;room.restore=false;
   if(room.draft.detached)room.el.querySelector('.meeting-jump').hidden=false;
   for(const el of room.el.querySelectorAll('[data-track]')){
    const top=room.draft.scroll.get(el.dataset.track);
    move(el,top??el.scrollTop)
   }
  }
  const log=dlg.querySelector('.meeting-log');
  if(log?.dataset.job===t.id&&log.dataset.size!==h.length+'-'+t.floor?.phase+'-'+(t.floor?.posts?.length||0))fillLog(log,t)
 }
 function author(t,row){
  if(row.stage==='user')return '<b>我</b>';
  const seat=t.spec.seats.find(x=>x.id===row.seat)||row;
  return identity(t,seat)
 }
 function visible(t,row){
  const text=plain(row.text,t.spec.mode==='duel');
  if(row.seat&&room?.id===t.id&&floorHeld()&&t.floor?.seq===t.state.count&&row.seat===t.floor?.seat&&
    (row.stage==='chat'||row.stage==='duel')&&row===t.state.history.findLast(x=>x.stage===row.stage&&x.seat===row.seat)){
   const active=room.views.find(x=>x.id===row.seat)?.voice?.active;
   if(active?.text&&text.startsWith(active.text.slice(0,active.offset)))return text.slice(0,active.offset);
   return ''
  }
  return text
 }
 function actions(t,row){
  if(!row?.id)return '';
  const i=row.id-1;
  const tool=(a,title,ico)=>`<button type="button" class="bare" data-a="${a}" data-v="${e(t.id)}" title="${title}" aria-label="${title}">${icon(ico)}</button>`;
  return `<div class="live-actions" data-index="${i}">${tool('liveCopy','复制发言','copy')}${tool('liveQuote','引用发言','quote')}${libraryStar(t,i)}${tool('liveExport','导出发言（Markdown）','download')}</div>`
 }
 function actionBar(container,t,row){
  const prev=container.querySelector('.live-actions');
  if(prev&&Number(prev.dataset.index)===row?.id-1)return;
  prev?.remove();
  if(row?.id)container.insertAdjacentHTML('beforeend',actions(t,row))
 }
 async function messageAction(t,el,action){
  const row=t.state.history[Number(el.closest('.live-actions').dataset.index)];
  const text=visible(t,row);
  if(!text)return;
  const name=row.seat?row.seat+' · '+speakerProfile(t,row.model).name:tr('我');
  const quote='> '+name+'\n> '+text.replaceAll('\n','\n> ')+'\n\n';
  if(action==='export')return download('Nexus-'+t.id+'-'+row.id+'.md','# '+name+'\n\n'+row.stamp+'\n\n'+text);
  // A restricted answer must never be inserted into the public input.
  if(action==='quote'&&!row.private&&quoteFloor(quote))return;
  try{
   await navigator.clipboard.writeText(action==='quote'?quote:text);
   toast(action==='quote'?'已复制引用':'已复制发言')
  }catch{toast('复制失败，请手动选择文字')}
 }
 window.addEventListener('library-change',ev=>{
  if(!room?.el.isConnected||room.id!==ev.detail.id||T?.id!==room.id)return;
  const log=dlg.querySelector('.meeting-log[data-job]');
  if(log&&dlg.querySelector('#live-star-filter')?.checked)fillLog(log,T)
 });
 function fillLog(el,t){
  const h=t.state.history||[],previous=el.scrollTop,pinned=el.scrollHeight-previous-el.clientHeight<32;
  const id=el.dataset.seat,stars=dlg.querySelector('#live-star-filter')?.checked;
  const rows=h.filter((x,i)=>(!id||x.seat===id)&&(!stars||t.library?.messages?.includes(i)));
  const view=room.views.find(x=>x.id===id);
  if(!stars&&view?.voice?.active?.live){
   const item=view.voice.active,seat=t.spec.seats.find(x=>x.id===id);
   rows.push({...seat,seat:id,stage:room.mode==='duel'?'duel':'chat',text:item.text.slice(0,item.offset)})
  }
  // Posts awaiting the current model are already persisted in the floor inbox.
  if(!id&&!stars)for(const post of t.floor?.posts||[])rows.push({...post,stage:'user',seat:''});
  el.dataset.size=h.length+'-'+t.floor?.phase+'-'+(t.floor?.posts?.length||0);
  el.innerHTML=`<h3 translate="no">${e(t.question)}</h3>`+rows.map(x=>`<article>
   <div class="meeting-log-title">${author(t,x)}
   <small>${e(stageName(x))}</small>
   ${x.side?badge(sideName[x.side]):''}
   ${x.side&&x.new_side&&x.new_side!==x.side?icon('arrow-right')+badge(sideName[x.new_side]):''}
   ${x.private?badge('限本组','warn'):''}
   <small class="meeting-time">${e(x.stamp?.replace('T',' ').slice(0,19))}</small></div>
   ${x.targets?.length?'<small class="mint">'+x.targets.map(id=>'@'+e(id)).join(' ')+'</small>':''}
   <div class="markdown">${markdown(visible(t,x))}</div>${actions(t,x)}
   </article>`).join('');
  if(!rows.length)el.insertAdjacentHTML('beforeend',empty('暂无记录'));
  polish();el.scrollTop=pinned&&followEnabled()?el.scrollHeight:previous
 }
 function history(t,seat='',stars=false){
  const usage=t.usage||[],cost=usage.reduce((n,x)=>n+(x.amount??x.hold??0),0);
  const tools=seat?identity(t,t.spec.seats.find(x=>x.id===seat)):`<small>调用次数</small><b>${usage.length}</b><small>API 占用</small><b>${money(cost)}</b>`;
  modal('发言记录',`<div class="row">${tools}<div class="space"></div>
    ${seat?btn('meetingHistory','全部发言','history','',t.id):t.status==='completed'?btn('meetingExport','导出全文','download','',t.id):''}</div>
    <label class="check"><input type="checkbox" id="live-star-filter" ${stars?'checked':''}>仅看收藏发言</label>
   <div class="meeting-log" data-job="${e(t.id)}" data-seat="${e(seat)}"></div>`,null,'',true);
  const log=dlg.querySelector('.meeting-log');
  dlg.querySelector('#live-star-filter').onchange=()=>{if(T?.id===t.id)fillLog(log,T)};
  fillLog(log,t)
 }
 function results(t){
  const s=t.state,stage=s.mode==='work'?'work':s.mode;
  const rows=s.seats.map(seat=>s.history.findLast(row=>row.seat===seat.id&&row.stage===stage)).filter(Boolean);
  const reason=t.result?.summary||s.reason;
  modal('结果',`<div class="meeting-log meeting-result"><h3 translate="no">${e(t.question)}</h3>
   <small>${e(reason)}</small>
   ${rows.map(row=>`<article><div class="meeting-log-title">${author(t,row)}
    ${row.new_side?badge(sideName[row.new_side]):''}${row.private?badge('限本组','warn'):''}</div>
    <div class="markdown">${markdown(visible(t,row))}</div>${actions(t,row)}</article>`).join('')}</div>
   <div class="row">${btn('meetingHistory','发言记录','history','',t.id)}${btn('meetingExport','导出全文','download','',t.id)}</div>`,null,'',true)
 }
 async function approve(t){
  if(!t.state.confirm||t.state.approved||room.approving)return;
  const assignments={},fields=[...room.el.querySelectorAll('textarea[data-assignment]')];
  if(fields.length!==Object.keys(t.state.assignments||{}).length||room.draft.token!==t.state.confirm.token)return;
  for(const field of fields){
   field.setCustomValidity(field.value.trim()&&field.value.length<=8000?'':tr('请填写工作内容（最多 8000 字）'));
   if(!field.reportValidity())return;
   assignments[field.dataset.assignment]=field.value.trim()
  }
  const active=room;
  active.approving=true;fields.forEach(el=>el.readOnly=true);
  try{await cmd('approve',{token:t.state.confirm.token,assignments})}
  finally{active.approving=false;fields.forEach(el=>el.readOnly=false)}
 }
 const currentRoom=fn=>(value,el)=>{
  if(T?.kind==='meeting'&&T.id===room?.id&&T.id===current&&el?.isConnected&&(!value||value===current))return fn(T,el)
 };
 const meetingActions={
  meetingHistory:currentRoom(t=>history(t)),
  meetingLatest:currentRoom(jump),
  meetingStarLog:currentRoom(t=>history(t,'',true)),
  liveCopy:currentRoom((t,el)=>messageAction(t,el,'copy')),
  liveQuote:currentRoom((t,el)=>messageAction(t,el,'quote')),
  liveExport:currentRoom((t,el)=>messageAction(t,el,'export')),
  meetingSeatHistory:currentRoom((t,el)=>history(t,el.closest('.meeting-row').dataset.seat)),
  meetingExport:currentRoom(t=>exportDialog(t)),
  toolApprove:currentRoom(t=>cmd('access',{token:t.state.confirm.token})),
  meetingApprove:currentRoom(approve),
  meetingResult:currentRoom(results)
 };
 return {meetingPlain:plain,meetingActions,meetingView:update,meetingStream:()=>update(T)}
})();
