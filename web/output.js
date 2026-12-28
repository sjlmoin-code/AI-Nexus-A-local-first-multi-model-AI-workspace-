'use strict';

// The display clock is independent of the provider's stream and token limits.
const outputControl=(()=>{
 const key='nexus.output.cps',instant=125,standard=40;
 const qualities={eco:1200,balanced:2400,high:4096};
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 const valid=n=>Number.isInteger(n)&&n>=5&&n<=instant&&n%5===0;
 let rate=motion.matches?instant:standard;
 try{const n=Number(localStorage.getItem(key));if(valid(n))rate=n}catch{}
 window.addEventListener('storage',ev=>{if(ev.key===key&&valid(Number(ev.newValue)))rate=Number(ev.newValue)});
 const speedLabel=n=>n===instant?'直接显示':n+' 字/秒';
 function advance(item,speed=rate){
  const now=performance.now(),text=item.text;
  if(speed===instant){item.offset=text.length;item.credit=0;item.clock=now;return}
  // Never build up a backlog of time during an interruption or an empty stream.
  const elapsed=item.clock===undefined?0:Math.min(100,Math.max(0,now-item.clock));
  item.credit=item.clock===undefined?1:(item.credit||0)+speed*elapsed/1000;
  item.clock=now;
  while(item.offset<text.length&&item.credit>=1){
   item.offset+=text.codePointAt(item.offset)>65535?2:1;
   item.credit--
  }
  if(item.offset>=text.length)item.credit=0
 }
 function open(){
  const d=page==='new'&&!current?discussionDraft():null;
  const chat=page==='chat'&&!current?chatKey():null;
  const modelId=d?d.seats[0]?.model:T?.floor?.seat&&T?.spec?.seats?.find(s=>s.id===T.floor.seat)?.model||
   T?.spec?.model||T?.spec?.seats?.[0]?.model||activeChat;
  const m=model(modelId),iconHtml=m?.id?modelMark(m):icon('bot');
  const quality=d?.quality||'balanced',limit=(chat?chatPreferences(m).tokens:d?.tokens)??qualities[quality];
  const tokenField=field('tokens','每次最大输出 Token',limit,'number','required min="128" max="8192" step="1"');
  const sample=tr('从一个具体的问题开始，先列出你已经知道的事实，再找出最值得验证的假设。这样，每一步讨论都能帮助你做出更清晰的选择。');
  const options=d?`<section class="output-options">
   <label class="quality-line"><span>运行质量</span>
    <select name="quality">${opts({eco:'经济',balanced:'均衡',high:'高质量'},quality)}</select></label>
   ${tokenField}
   <small>质量预设决定本次讨论的输出上限，可手动修改。CLI 仅按提示限制。</small>
  </section>`:chat?tokenField:'';
  modal('输出控制',`<div class="output-preview">
   <div class="preview-avatar">${iconHtml}</div>
   <div class="preview-surface">
    <div class="row"><b translate="no">${e(m?.name||'AI Nexus')}</b><small>输出示例</small></div>
    <p id="sample-output" translate="no"></p>
   </div>
  </div>
  <div class="speed-settings">
   <div class="row"><label for="output-speed">输出速度</label><output for="output-speed" id="rate-label"></output>
   <div class="space"></div>${btn('defaultSpeed','恢复默认速度','rotate-ccw','bare')}</div>
   <input type="range" id="output-speed" name="speed" min="5" max="${instant}" step="5" value="${rate}">
   <div class="row between"><small>慢</small><small>快</small><small>直接显示</small></div>
  </div>${options}
  <small class="output-tip">速度保存在本机，只控制文字显示，不改变模型生成速度或费用。</small>`,values=>{
   const n=Number(values.speed);
   if(!valid(n))return false;
   rate=n;
   try{localStorage.setItem(key,String(rate))}catch{toast('速度仅在当前窗口生效')}
   if(chat&&chat===chatKey()&&page==='chat')chatSettings.set(chat,{...chatSettings.get(chat),tokens:Number(values.tokens)});
   if(d&&d===discussionDraft()&&page==='new'){
    clearDraftUndo(d);
    d.quality=values.quality;d.tokens=Number(values.tokens);
    paint()
   }
  },'调节完成');
  const slider=$('#output-speed'),label=$('#rate-label'),output=$('#sample-output');
  let timeout,cursor;
  function show(){
   if(!slider.isConnected||!dlg.open)return;
   advance(cursor,slider.valueAsNumber);
   output.textContent=sample.slice(0,cursor.offset);
   if(cursor.offset<sample.length)timeout=setTimeout(show,16);
   else if(slider.valueAsNumber!==instant)timeout=setTimeout(()=>{cursor={text:sample,offset:0};show()},1800)
  }
  function restart(wait){
   clearTimeout(timeout);
   cursor={text:sample,offset:0};
   output.textContent='';
   label.textContent=speedLabel(slider.valueAsNumber);
   slider.setAttribute('aria-valuetext',tr(label.textContent));
   slider.style.setProperty('--filled',((slider.valueAsNumber-5)/(instant-5)*100)+'%');
   if(wait)timeout=setTimeout(show,340);else show()
  }
  slider.oninput=()=>restart(true);
  const reset=dlg.querySelector('[data-a=defaultSpeed]');
  reset.onclick=ev=>{ev.preventDefault();slider.value=standard;restart(true);slider.focus()};
  const qualitySelect=dlg.querySelector('[name=quality]');
  if(qualitySelect)qualitySelect.onchange=()=>{dlg.querySelector('[name=tokens]').value=qualities[qualitySelect.value]};
  restart(false);
  slider.focus({preventScroll:true})
 }
 return {open,advance,qualityLimit:q=>qualities[q]??2400,instant:()=>rate===instant}
})();
