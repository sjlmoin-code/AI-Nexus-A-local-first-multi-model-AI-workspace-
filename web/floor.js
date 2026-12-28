'use strict';
// The browser stops playback synchronously. The service holds the next request
// until the current speaker finishes and any requested follow-up is sent.
const {floorHeld,renderFloor,floorDelivered,quoteFloor}=(()=>{
 const drafts=new Map();
 function state(id){
  if(!drafts.has(id))drafts.set(id,{text:'',targets:[],busy:false,send:false,typing:false});
  return drafts.get(id)
 }
 function held(){
  return T?.kind==='meeting'&&(T.floor?.phase==='typing'||state(T.id).typing)
 }
 async function change(t,action){
  const d=state(t.id),seq=t.floor.seq;
  const phase=t.floor.phase,sent=d.text,targets=[...d.targets];
  if(d.busy||Date.now()<(d.retryAt||0))return;
  d.busy=true;
  if(action==='say'){
   d.sending=true;
   const box=$('#my-seat textarea');
   if(box)box.readOnly=true
  }
  try{
   const next=await api('floor',{id:t.id,seq,action,...(action==='say'?{text:sent,targets,follow_up:d.follow===true}:{} )});
   if(action==='say'){
    d.claimed=null;d.text='';d.send=false;d.typing=false;d.targets=[];
    if(current===t.id&&$('#my-seat textarea'))$('#my-seat textarea').value=''
   }
   if(current===t.id&&T?.floor?.seq===seq){
    T.floor=next;
    if(action==='say')render(T);
    if(action==='delivered'||action==='say')await refreshTask()
   }
  }catch(error){
   d.retryAt=Date.now()+700;
   if(action==='say')d.send=false;
   if(current===t.id){
    try{await refreshTask()}catch{}
    // The server may already have committed the post before the reply was lost.
    const known=T?.state?.history?.some(r=>r.stage==='user'&&r.turn===seq&&r.interrupted===(phase==='typing')&&r.text===sent.trim());
    const pending=T?.floor?.seq===seq&&T.floor.posts?.some(r=>r.interrupted===(phase==='typing')&&r.text===sent.trim());
    if(action==='say'&&(known||pending)&&d.text===sent){
     d.text='';d.typing=false;d.targets=[];
     if($('#my-seat textarea'))$('#my-seat textarea').value=''
    }else if(action==='say'||action==='hold')toast(error.message)
   }
  }finally{
   d.busy=false;d.sending=false;
   if(current===t.id&&T?.kind==='meeting')render(T)
  }
 }
 function delivered(seat,seq){
  if(current!==T?.id||T.status!=='running'||held()||T.floor.seat!==seat||T.floor.seq!==seq||!T.floor.ready)return;
  change(T,'delivered')
 }
 function quoteFloor(text){
  const input=$('#my-seat textarea');
  if(!input||input.readOnly||input.closest('[hidden]'))return false;
  if(text.length+input.value.length>input.maxLength)throw Error(tr('每条消息限 1 至 24000 字'));
  if(dlg.open)closeDialog();
  input.setRangeText(text,0,0,'end');
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.focus();return true
 }
 function mount(container,t,d){
  const seats=t.spec.seats;
  container.innerHTML=`<div class="my-identity"><span>${icon('user-round')}</span><b>我</b></div>
   <div class="my-area">
    <div class="my-latest" translate="no" hidden></div>
    <div class="my-targets" hidden></div>
    <div class="my-talk">
     <button type="button" class="bare" id="my-mention" aria-expanded="false" aria-controls="mention-picker" title="点名回复" aria-label="点名回复">@</button>
     <div id="mention-picker" hidden>
      <div><b>点名回复</b><button type="button" class="bare" id="mention-done">完成选择</button></div>
      <small>公开发言，按点名顺序优先回复，受剩余次数和预算限制。</small>
      ${t.spec.mode==='duel'?'<small>辩论仍按正反方交替。</small>':''}
      <label class="check"><input type="checkbox" value="all">全体席位</label>
      ${seats.map(s=>`<label class="check"><input type="checkbox" value="${e(s.id)}"><b translate="no">${e(s.id)}</b><span translate="no">${e(speakerProfile(t,s.model).name)} · ${e(s.role)}</span></label>`).join('')}
     </div>
     <textarea id="reply" aria-label="我的发言" placeholder="输入即暂停 AI 发言…" maxlength="24000" rows="1"></textarea>
     <button type="button" class="primary" id="my-send" title="Enter">${icon('arrow-up')}<span>发送</span></button>
    </div><div class="my-options"><div class="my-status" role="status"></div>
     <label class="check my-follow"><input type="checkbox" id="my-follow"><span>说完后等我补充</span></label></div></div>`;
  const input=container.querySelector('textarea'),send=container.querySelector('#my-send');
  const picker=container.querySelector('#mention-picker'),mention=container.querySelector('#my-mention');
  const checks=[...picker.querySelectorAll('input')];
  function sync(){
   for(const check of checks)check.checked=check.value==='all'?d.targets.length===seats.length:d.targets.includes(check.value);
   checks[0].indeterminate=!!d.targets.length&&!checks[0].checked
  }
  function toggle(open){
   picker.hidden=!open;mention.setAttribute('aria-expanded',String(open));
   sync();edit();
   if(!open)input.focus()
  }
  mention.onclick=()=>toggle(picker.hidden);
  picker.querySelector('#mention-done').onclick=()=>toggle(false);
  picker.onchange=ev=>{
   const {value,checked}=ev.target;
   if(value==='all')d.targets=checked?seats.map(s=>s.id):[];
   else if(checked)d.targets.push(value);
   else d.targets=d.targets.filter(x=>x!==value);
   sync();edit()
  };
  picker.onkeydown=ev=>{if(ev.key==='Escape'){ev.preventDefault();toggle(false)}};
  input.onpointerdown=()=>{if(!picker.hidden)toggle(false)};
  const follow=container.querySelector('#my-follow');
  follow.checked=!!d.follow;
  follow.onchange=()=>{d.follow=follow.checked};
  input.value=d.text;
  function edit(composing=false){
   if(current!==t.id||!T||d.sending)return;
   if(d.text&&!input.value&&picker.hidden)d.targets=[];
   d.text=input.value;
   d.typing=(composing||!!d.text||!picker.hidden||d.targets.length>0)&&T.floor?.phase!=='required';
   if(T.floor?.phase==='typing')d.claimed=T.floor.seq;
   render(T)
  }
  function submit(){
   if(current!==t.id||!T||d.sending||!input.value.trim())return;
   picker.hidden=true;mention.setAttribute('aria-expanded','false');d.send=true;edit()
  }
  input.oninput=ev=>{
   const i=input.selectionStart;
   if(!mention.disabled&&!ev.isComposing&&ev.data==='@'&&/(^|\s)@$/.test(input.value.slice(0,i))){
    input.setRangeText('',i-1,i,'end');toggle(true)
   }else{
    if(!picker.hidden&&!ev.isComposing){picker.hidden=true;mention.setAttribute('aria-expanded','false')}
    edit(ev.isComposing)
   }
  };
  input.oncompositionstart=()=>edit(true);
  input.oncompositionend=()=>edit();
  input.onkeydown=ev=>{
   if(ev.isComposing)return;
   if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();submit()}
   if(ev.key==='Escape'){ev.preventDefault();if(!picker.hidden)toggle(false);else{d.targets=[];input.value='';edit()}}
  };
  send.onclick=submit
 }
 function render(t){
  const container=$('#my-seat');
  if(!container||t.id!==current)return;
  const d=state(t.id),gate=t.floor||{},phase=gate.phase;
  if(phase==='return'||(phase==='required'&&d.typing)||gate.seq!==d.claimed&&d.claimed!=null){
   d.typing=false;d.claimed=null;d.send=false
  }
  const last=gate.posts?.at(-1)||t.state.history?.findLast(r=>r.stage==='user');
  const active=t.spec.live_floor&&['queued','running','paused','failed'].includes(t.status)&&
    (!t.state.phase||['chat','duel'].includes(t.state.phase));
  container.hidden=!active&&!last;
  if(container.hidden)return;
  if(!container.firstChild)mount(container,t,d);
  const input=container.querySelector('textarea'),old=container.querySelector('.my-latest'),send=container.querySelector('#my-send');
  old.hidden=!last;
  if(last){
   const message=(last.targets?.length?last.targets.map(id=>'@'+id).join(' ')+'  ':'')+last.text;
   if(old.textContent!==message)old.textContent=message
  }
  container.querySelector('.my-talk').hidden=!active;
  const hint=container.querySelector('.my-status');
  const writing=phase==='typing'||d.typing;
  const canType=active&&t.status==='running'&&['speaking','display','typing','required'].includes(phase);
  const info=!active?'':phase==='required'?'轮到你发言，发送后其他 AI 才会继续。':
   phase==='return'?'刚才的 AI 正在继续发言，接下来轮到你。':
   writing?'已暂停发言。发送后由原来的 AI 继续，清空输入可取消插话。':'Enter 发送 · Shift + Enter 换行';
  container.dataset.phase=phase==='required'?'required':writing?'typing':phase;
  const placeholder=phase==='required'?'请补充你的看法…':phase==='return'?'等当前 AI 说完…':'输入即暂停 AI 发言…';
  if(input.dataset.hint!==placeholder){input.dataset.hint=placeholder;input.placeholder=placeholder}
  input.readOnly=!canType||!!d.sending||!!d.send;
  container.querySelector('.my-follow').hidden=!active||phase==='required'||phase==='return';
  container.querySelector('#my-follow').disabled=!!d.send;
  const mention=container.querySelector('#my-mention'),picker=container.querySelector('#mention-picker');
  const limit=t.spec.mode==='duel'?t.spec.rounds*2:t.spec.speeches;
  const permits=gate.seq<limit&&(t.spec.mode!=='duel'||new Set((t.state.seats||t.spec.seats).map(s=>s.side)).size>1);
  mention.disabled=input.readOnly||!permits;
  const label=tr(permits?'点名回复':'没有剩余发言次数');
  if(mention.title!==label)mention.title=label;
  if(mention.disabled){picker.hidden=true;mention.setAttribute('aria-expanded','false')}
  const selected=container.querySelector('.my-targets');
  selected.hidden=!active||!d.targets.length;
  if(selected.dataset.ids!==d.targets.join()){
   selected.dataset.ids=d.targets.join();
   selected.innerHTML=d.targets.map(id=>`<button type="button" class="bare" translate="no" data-remove="${e(id)}">@${e(id)} ×</button>`).join('');
   selected.onclick=ev=>{
    const id=ev.target.dataset.remove;
    if(!id||d.sending)return;
    d.targets=d.targets.filter(s=>s!==id);
    picker.hidden=true;mention.setAttribute('aria-expanded','false');
    input.dispatchEvent(new Event('input'));input.focus()
   }
  }
  send.disabled=input.readOnly||!d.text.trim()||d.send;
  hint.hidden=!info;
  if(hint.dataset.message!==info){hint.dataset.message=info;hint.textContent=info}
  if(!canType||d.busy||Date.now()<(d.retryAt||0))return;
  if(phase==='typing'&&!d.typing&&!d.text){
   // After a refresh the unsubmitted text is intentionally absent. Keep the
   // floor reserved until the person types or explicitly releases it.
   if(d.claimed===gate.seq){d.claimed=null;change(t,'release')}
   else if(!container.querySelector('.my-release')){
    const release=document.createElement('button');release.type='button';release.className='bare my-release';
    release.textContent='取消插话';release.onclick=()=>change(t,'release');hint.append(release)
   }
   return
  }
  if(phase!=='typing'||d.typing||d.text)container.querySelector('.my-release')?.remove();
  if(d.typing&&['speaking','display'].includes(phase)){d.claimed=gate.seq;change(t,'hold');return}
  if(d.send&&['typing','required'].includes(phase))change(t,'say')
 }
 return {quoteFloor,renderFloor:render,floorHeld:held,floorDelivered:delivered}
})();
NexusLocale.add(`
说完后等我补充|說完後等我補充|Let me speak again next|Volver a intervenir al terminar la IA|AI の発言後にもう一度話す|AI 발언 후 내가 다시 말하기|Me redonner la parole ensuite|Danach erneut zu Wort kommen
请补充你的看法…|請補充你的看法…|Add your thoughts…|Añade tu opinión…|あなたの意見を入力…|의견을 덧붙여 주세요…|Ajoutez votre avis…|Ergänzen Sie Ihre Einschätzung…
等当前 AI 说完…|等目前的 AI 說完…|Waiting for the speaker to finish…|Esperando a que termine la IA…|発言の終了を待っています…|발언이 끝날 때까지 기다리는 중…|En attente de la fin de la réponse…|Die KI spricht noch…
我的发言|我的發言|My message|Mi mensaje|自分の発言|내 발언|Mon intervention|Mein Beitrag
输入即暂停 AI 发言…|輸入即暫停 AI 發言…|Type to pause the speaker…|Escribe para pausar a la IA…|入力すると発言が一時停止します…|입력하면 AI 발언이 일시 정지됩니다…|Écrivez pour suspendre la réponse…|Tippen unterbricht den Beitrag…
轮到你发言，发送后其他 AI 才会继续。|輪到你發言，傳送後其他 AI 才會繼續。|Your turn. The other AIs will wait for your message.|Tu turno. Las demás IA esperan tu mensaje.|あなたの番です。送信すると他の AI が続けます。|내 차례입니다. 메시지를 보내야 다른 AI가 계속합니다.|À vous de parler. Les autres IA attendent votre message.|Sie sind dran. Die anderen KIs warten auf Ihren Beitrag.
刚才的 AI 正在继续发言，接下来轮到你。|剛才的 AI 正在繼續發言，接下來輪到你。|The speaker is finishing. You are next.|La IA termina su intervención. Después te toca a ti.|AI が発言を再開しました。次はあなたの番です。|AI가 발언을 마치면 내 차례입니다.|L’IA termine son intervention. Vous avez ensuite la parole.|Die KI beendet ihren Beitrag. Danach sind Sie dran.
已暂停发言。发送后由原来的 AI 继续，清空输入可取消插话。|已暫停發言。傳送後由原來的 AI 繼續，清空輸入可取消插話。|Paused. Send to let the speaker finish, or clear your draft to cancel.|En pausa. Envía el mensaje para que termine la IA o borra el texto para cancelar.|一時停止中。送信すると AI が発言を再開します。入力を消すと割り込みを取り消せます。|일시 정지됨. 보내면 AI가 이어서 발언합니다. 지우면 취소됩니다.|En pause. Envoyez votre message pour laisser l’IA finir ou effacez le texte pour annuler.|Pausiert. Senden Sie Ihren Beitrag oder löschen Sie den Text, um die Unterbrechung abzubrechen.
Enter 发送 · Shift + Enter 换行|Enter 傳送 · Shift + Enter 換行|Enter to send · Shift + Enter for a new line|Enter para enviar · Mayús + Enter para nueva línea|Enter で送信 · Shift + Enter で改行|Enter 전송 · Shift + Enter 줄 바꿈|Entrée pour envoyer · Maj + Entrée pour un saut de ligne|Enter zum Senden · Umschalt + Enter für eine neue Zeile
取消插话|取消插話|Cancel interruption|Cancelar interrupción|割り込みを取り消す|끼어들기 취소|Annuler l’intervention|Unterbrechung abbrechen
当前会议无法发言|目前會議無法發言|This meeting is not accepting messages.|Esta reunión no acepta mensajes.|この会議では今は発言できません。|현재 회의에서 발언할 수 없습니다.|Cette réunion n’accepte pas de messages.|Diese Sitzung nimmt keine Beiträge an.
发言席位已更新，请稍后重试|發言席位已更新，請稍後重試|The speaker changed. Please try again.|Cambió el turno. Inténtalo de nuevo.|発言者が変わりました。もう一度お試しください。|발언자가 바뀌었습니다. 다시 시도하세요.|Le tour a changé. Réessayez.|Der Sprecher hat gewechselt. Bitte erneut versuchen.
请先确认全部分工|請先確認全部分工|Confirm all assignments first.|Primero confirma todas las tareas.|全ての分担を先に確認してください。|모든 업무 배정을 먼저 확인하세요.|Confirmez d’abord toutes les tâches.|Bestätigen Sie zuerst alle Aufgaben.
`);
