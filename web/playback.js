'use strict';

// Keep the cursor when a streamed chat answer becomes a saved message. Old
// conversations, copy and export always use the complete stored text.
const playback=(()=>{
 let chat,session,clock;
 const fresh=()=>({text:'',offset:0});
 function watch(id,after=0){
  chat={...fresh(),id,after}
 }
 function update(cursor,text){
  if(!text.startsWith(cursor.text.slice(0,cursor.offset)))Object.assign(cursor,fresh(),{clock:undefined});
  cursor.text=text;
  return cursor
 }
 function answer(t,x,i){
  if(t.id===chat?.id&&i>=chat.after&&i===t.state.history.length-1){
   update(chat,x.text);
   if(chat.offset<x.text.length&&!outputControl.instant())return '<div class="chat-playback" translate="no"></div>';
   chat=null
  }
  return '<div class="markdown">'+markdown(x.text)+'</div>'
 }
 function render(t,streams,el){
  clearTimeout(clock);
  if(session?.id!==t.id)session={id:t.id,cursors:new Map()};
  const pending=[],entries=Object.entries(streams);
  for(const key of session.cursors.keys())if(!streams[key])session.cursors.delete(key);
  const final=t.id===chat?.id&&document.querySelector('.chat-playback');
  if(final)pending.push({node:final,cursor:chat,final:true});
  const html=entries.map(([,x])=>'<div class="item"><div class="row">'+streamSpeaker(t,x.seat)+
   '<small class="mint">正在输出</small></div><pre></pre></div>').join('');
  if(el.dataset.streams!==html){el.innerHTML=html;el.dataset.streams=html}
  const nodes=el.querySelectorAll('pre');
  entries.forEach(([key,x],i)=>{
   const cursor=t.id===chat?.id&&!final?chat:session.cursors.get(key)||fresh();
   session.cursors.set(key,cursor);
   pending.push({node:nodes[i],cursor:update(cursor,streamText(t,x)||'')})
  });
  function tick(){
   if(!el.isConnected||current!==t.id)return;
   let more=false;
   const follow=body.scrollHeight-body.scrollTop-body.clientHeight<64;
   for(const {node,cursor,final} of pending){
    if(!node.isConnected)continue;
    outputControl.advance(cursor);
    if(final&&cursor.offset>=cursor.text.length){
     node.outerHTML='<div class="markdown">'+markdown(cursor.text)+'</div>';
     if(chat===cursor)chat=null;
     polish()
    }else{
     const part=cursor.text.slice(0,cursor.offset)||tr('等待响应…');
     if(node.textContent!==part)node.textContent=part;
     if(cursor.offset<cursor.text.length)more=true
    }
   }
   if(follow&&t.kind==='chat')body.scrollTop=body.scrollHeight;
   if(more)clock=setTimeout(tick,16)
  }
  if(pending.length)tick()
 }
 function leave(){clearTimeout(clock);chat=null;session=null}
 return {watch,answer,render,leave}
})();
