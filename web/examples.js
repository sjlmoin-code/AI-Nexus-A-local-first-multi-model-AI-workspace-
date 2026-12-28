'use strict';

// Suggestions never enter a draft, a cost estimate or an API request before acceptance.
const suggestion=(()=>{
 const previous=new Map();
 let currentExample=null;
 const prefix={'zh-CN':'例如：','zh-TW':'例如：',en:'For example, ',es:'Por ejemplo, ',ja:'例：',ko:'예시: ',fr:'Par exemple, ',de:'Beispiel: '};
 function choose(d,force=false){
  const lang=NexusLocale.code,mode=d.mode,key=lang+'/'+mode;
  if(!force&&currentExample?.draft===d&&currentExample.key===key)return currentExample.text;
  const list=S.examples?.[lang]?.[mode]||S.examples?.['zh-CN']?.[mode];
  let text,index;
  if(list?.length){
   // Preserve the topic when only the display language changes.
   if(!force&&currentExample?.draft===d&&currentExample.mode===mode&&list[currentExample.index]){
    index=currentExample.index
   }else{
    const last=previous.get(key);
    const skip=list.length>1&&last!==undefined;
    index=Math.floor(Math.random()*(list.length-Number(skip)));
    if(skip&&index>=last)index++
   }
   text=list[index]
  }else{
   text=tr(mode==='duel'?'例如，大学生应该优先实习吗？':mode==='work'?'请把以下目标拆成一周行动计划，列出每天要做的事和验收标准。':'例如，大一如何平衡课程学习和项目实践？').replace(/^例如[，：]/,'')
  }
  currentExample={draft:d,key,text,index,mode};previous.set(key,index);
  return text
 }
 function refresh(next=false){
  const input=$('#question');
  if(page!=='new'||!input||current)return;
  const d=discussionDraft(),sample=choose(d,next);
  const hasCatalog=S.examples?.[NexusLocale.code]?.[d.mode]?.length;
  input.placeholder=hasCatalog||NexusLocale.code.startsWith('zh')?prefix[NexusLocale.code]+sample:sample;
  const hints=$('.sample-hints');
  hints.querySelector('kbd').hidden=!!input.value;
  hints.querySelector('[data-a=shuffleExample]').hidden=!!input.value
 }
 function accept(){
  const d=discussionDraft(),input=$('#question');
  if(page!=='new'||!input||current)return;
  const text=choose(d),prior=snapshotDraft(d);
  d.question=text;rememberDraft(d,prior);
  paint();
  const next=$('#question');
  next.focus();next.setSelectionRange(text.length,text.length)
 }
 function attach(){
  const input=$('#question');
  refresh();
  input.addEventListener('input',()=>refresh());
  input.addEventListener('keydown',ev=>{
   if(ev.key!=='Tab'||ev.shiftKey||ev.ctrlKey||ev.metaKey||ev.altKey||ev.isComposing||ev.repeat||input.value||!input.placeholder)return;
   ev.preventDefault();accept()
  })
 }
 function enter(){
  currentExample=null
 }
 function focus(){
  const input=$('#question');
  if(input&&!input.value&&!dlg.open&&matchMedia('(pointer:fine)').matches)input.focus({preventScroll:true})
 }
 window.addEventListener('nexus-language',()=>refresh());
 return {attach,accept,enter,focus,shuffle(){refresh(true);$('#question')?.focus()}}
})();
