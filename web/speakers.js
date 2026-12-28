'use strict';

// Paths come only from this local allowlist, never from a model or its endpoint.
const brandLogos=Object.freeze({
 deepseek:'deepseek',openai:'openai',codex:'codex',claude:'claude',gemini:'gemini',
 qwen:'qwen',zhipu:'chatglm',minimax:'minimax',kimi:'kimi',xai:'grok',stepfun:'stepfun'
});
const supplierIcons={...brandLogos,claude:'anthropic',gemini:'google',qwen:'alibabacloud',zhipu:'zhipu',kimi:'moonshot',xai:'xai'};
function supplierProfile(type){return {id:type,type,name:providerNames[type],supplier:true}}
function brandFor(m){
 if(m.supplier)return Object.hasOwn(supplierIcons,m.type)?supplierIcons[m.type]:'';
 if(m.id==='mock')return '';
 if(m.id==='codex')return 'codex';
 if(m.managed)return 'qwen';
 if(Object.hasOwn(brandLogos,m.type))return brandLogos[m.type];
 // Local gateways often expose a vendor model under an OpenAI-compatible API.
 const family=String(m.model||'').split('/').pop().toLowerCase()
  .match(/^(deepseek|claude|gemini|qwen|glm|minimax|kimi|moonshot|grok|step|gpt|codex)(?=$|[-._\d])/);
 if(!family)return '';
 const key=family[1];
 return ({glm:'chatglm',moonshot:'kimi',grok:'grok',step:'stepfun',gpt:'openai'})[key]||brandLogos[key]||''
}
function modelMark(m,inOption=false){
 const logo=brandFor(m);
 const custom=/^data:image\/(png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(m.avatar||'')?m.avatar:'';
 const src=custom||(logo?'/vendor/ai-icons/'+logo+'.svg':'');
 const id=String(m.id||m.model||m.name||'');
 const hue=Array.from(id).reduce((n,ch)=>(n*31+ch.codePointAt(0))%colors.length,0);
 const initial=Array.from(String(m.name||'').trim())[0]?.toUpperCase()||'AI';
 // Keep decorative initials out of option.text for keyboard matching and translation.
 const letter=e(m.id==='mock'?'AI':initial);
 const fallback=inOption?`<span data-initial="${letter}"></span>`:`<span>${letter}</span>`;
 return `<span class="model-mark${src?' branded':''}${custom?' personal':''}" translate="no" style="--mark:${colors[hue]}" aria-hidden="true">${src?`<img src="${e(src)}" width="22" height="22" alt="" draggable="false">`:''}${fallback}</span>`
}
document.addEventListener('error',ev=>{
 if(ev.target.matches?.('.model-mark img'))ev.target.parentElement.classList.remove('branded')
},true);
// Only mark explicit model controls. Keep the native value, form submission and keyboard handling.
function decorateModelPicker(picker,resolve=model){
 const rich=CSS.supports('appearance','base-select')&&'HTMLSelectedContentElement' in window;
 if(!rich){
  const wrap=document.createElement('span');
  wrap.className='model-select-fallback';
  picker.replaceWith(wrap);
  wrap.append(picker);
  const sync=()=>{
   wrap.querySelector('.model-mark')?.remove();
   const m=resolve(picker.value);
   if(m?.id)wrap.insertAdjacentHTML('afterbegin',modelMark(m))
  };
  picker.addEventListener('change',sync);
  sync();return
 }
 picker.classList.add('profile-picker');
 for(const option of picker.options){
  const m=option.value&&resolve(option.value);
  const seat=picker.id==='target'&&m?.id?option.value+' · ':'';
  const label=option.text.slice(seat.length);
  // selectedcontent clones these nodes, including the original label for subsequent language switches.
  const name=m?.id?` data-model-name="${e(m.name)}"`:'';
  const mark=m?.id?modelMark(m,true):'';
  option.innerHTML=(seat?`<span translate="no">${e(seat)}</span>`:'')+mark+`<span class="model-label" data-picker-label="${e(label)}"${name}>${e(label)}</span>`
 }
 picker.insertAdjacentHTML('afterbegin','<button type="button"><selectedcontent></selectedcontent></button>')
}
function modelField(name,label,value,choices=modelOptions()){
 return field(name,label,value,choices,'data-model-picker')
}
function modelCheck(m,label,checked){
 return `<label class="check model-check"><input type="checkbox" name="allow_${e(m.id)}" ${checked?'checked':''}>${modelMark(m)}<span data-model-name="${e(m.name)}">${e(label)}</span></label>`
}
function workMember(m,role,lead=false){
 return `<span class="badge work-member${lead?' green':''}"><span>${e(role)}</span>${modelMark(m)}<span translate="no">${e(modelTitle(m))}</span></span>`
}
function speakerProfile(t,mid){
 const profile=model(mid);
 const m=profile.id?profile:{...profile,id:mid,type:mid};
 // Keep the provider from the conversation or Work run if a profile was edited.
 const binding=t.kind==='chat'&&mid===t.spec.model?t.spec.chat_identity:
  ['agent','meeting'].includes(t.kind)?t.spec.bindings?.[mid]:null;
 return Array.isArray(binding)?{...m,type:binding[0],model:binding[1],managed:false}:m
}
function speaker(t,mid,caption=''){
 const m=speakerProfile(t,mid);
 return `<span class="speaker">${modelMark(m)}${caption?`<span>${e(caption)}</span>`:''}<b translate="no">${e(m.name)}</b></span>`
}
function concealed(t){
 // Match the backend's anonymous-by-default rule for scheduled and older runs.
 return t.kind==='debate'&&t.spec.anonymous!==false&&!(t.id===current&&t.status==='completed'&&showIdentity)
}
function seatMark(t,seat,mid){
 if(concealed(t)||!mid)return avatar(seat,Math.max(0,seat.charCodeAt(0)-65));
 return modelMark(speakerProfile(t,mid))
}
function seatSpeaker(t,seat,mid){
 const name=concealed(t)||!mid?`<b>席位 ${e(seat)}</b>`:
  `<b translate="no">${e(seat)} · ${e(model(mid).name)}</b>`;
 return `<span class="speaker">${seatMark(t,seat,mid)}${name}</span>`
}
function reportCredit(t){
 const s=t.state,seat=s.seats?.find(x=>x.id===s.editor);
 // Only the synthesis is authored by the editor. The application assembles the report.
 return s.synthesis&&seat?`<div class="row report-credit">${seatSpeaker(t,seat.id,seat.model)}<small>综合意见</small></div>`:''
}
function reportBody(t){
 const s=t.state,html=markdown(s.report);
 if(concealed(t))return html;
 // Decorate only the report generator's structured, numbered quotations.
 // Never derive a provider from arbitrary text in the report.
 const headers=new Map();
 for(const row of s.history||[]){
  if(!row.model||!row.seat||!['independent','public','cross'].includes(row.stage))continue;
  const label='#'+row.id+' 席位 '+row.seat+' · '+(row.blind?'盲评':row.private?'知情':'公开');
  if(s.report.includes('**'+label+'**  \n'+row.text))headers.set(label,row)
 }
 if(!headers.size)return html;
 const view=document.createElement('template');
 view.innerHTML=html;
 for(const title of view.content.querySelectorAll('p > strong:first-child')){
  const row=headers.get(title.textContent);
  if(!row||title.nextElementSibling?.tagName!=='BR')continue;
  title.insertAdjacentHTML('beforebegin',seatMark(t,row.seat,row.model))
 }
 return view.innerHTML
}
function nodeModels(spec,node){
 if(['model','summary'].includes(node.type))return [node.model||spec.models?.[0]].filter(Boolean);
 if(['parallel','debate'].includes(node.type))return node.models?.length?node.models:spec.models||[];
 return []
}
function engineeringSpeaker(spec,label){
 const models=spec.models?.length?spec.models:['codex','deepseek'];
 if(models.includes('mock'))return '';
 if(['工程实施','落实审查','边界评估·codex','独立复核·codex'].includes(label))return 'codex';
 return models.find((id,i)=>label==='调查'+(i+1)+'·'+id||label==='审查'+(i+1)+'·'+id)||''
}
function streamSpeaker(t,seat){
 const spec=t.spec;
 if(t.kind==='debate'){
  const member=(t.state.seats||spec.seats||[]).find(x=>x.id===seat);
  return seatSpeaker(t,seat,member?.model)
 }
 if(t.kind==='chat'||t.kind==='probe')return speaker(t,spec.model);
 if(t.kind==='engineering'){
  const id=engineeringSpeaker(spec,seat);
  return id?speaker(t,id,seat.split('·')[0]):e(seat)
 }
 // The engine keys parallel calls by node ID plus a 1-based seat. Do not
 // infer ownership from arrival order or the model's free-form reply.
 const candidates=new Set();
 for(const node of spec.nodes||[]){
  const multi=['parallel','debate'].includes(node.type);
  nodeModels(spec,node).forEach((mid,index)=>{
   if(seat===(multi?node.id+'-'+(index+1):node.id))candidates.add(mid)
  })
 }
 return candidates.size===1?speaker(t,[...candidates][0],seat):e(seat)
}
function streamText(t,x){
 const isDuel=t.kind==='workflow'&&t.spec.nodes?.some(n=>n.type==='debate'&&Array.isArray(n.sides)&&
  n.models?.some((_,i)=>x.seat===n.id+'-'+(i+1)));
 return isDuel?meetingPlain(x.text,true):x.text
}
function duelWorkflow(t){
 // A confirmation or output can forward the entire transcript unchanged.
 // Keep that payload available without showing it a second time.
 const shown=new Set(),cards=[];
 for(const node of t.spec.nodes){
  const x=t.state.nodes[node.id];
  if(!x)continue;
  const heading=`<div class="row">${stateTag(x.status)} <b>${e(flowKind(node))}</b> <small translate="no">${e(node.id)}</small></div>`;
  const repeat=x.output&&shown.has(x.output)&&['confirm','output'].includes(node.type);
  let reply=workflowReply(t,node.id,x);
  if(repeat)reply=`<details><summary>输出</summary>${reply}</details>`;
  if(x.output)shown.add(x.output);
  cards.push(`<section class="item">${heading}${reply}</section>`)
 }
 return '<div class="stack flow-duel-result">'+cards.join('')+'</div>'
}
function duelReplies(t,id,duel){
 const parts=duel.history.map(row=>{
  const side=row.side==='pro'?'正方':'反方';
  const move=row.new_side&&row.new_side!==row.side?' → <span>'+(row.new_side==='pro'?'正方':'反方')+'</span>':'';
  return `<div class="node-reply duel-reply" data-side="${row.side==='pro'?'pro':'con'}">
    <div class="row">${speaker(t,row.model,row.seat)}<span class="node-side">${side}</span>${move}<small>第 ${e(row.round)} 轮</small></div>
    <p translate="no">${e(row.text)}</p></div>`
 });
 if(parts.length>4){
  const open=T?.id===t.id&&$$('details[data-duel-log][open]').some(el=>el.dataset.duelLog===id);
  const older=parts.splice(0,parts.length-4);
  parts.unshift(`<details data-duel-log="${e(id)}" ${open?'open':''}><summary>… <span>发言记录</span> · ${older.length}</summary>${older.join('')}</details>`)
 }
 if(duel.reason)parts.push(`<small>${e(duel.reason)}</small>`);
 return parts.join('')
}
function workflowReply(t,id,x){
 const node=t.spec.nodes?.find(n=>n.id===id);
 if(!node)return `<p translate="no">${e(x.output)}</p>`;
 const duel=t.state.duels?.[id];
 if(node.type==='debate'&&duel?.history?.length)return duelReplies(t,id,duel);
 const models=nodeModels(t.spec,node);
 if(['model','summary'].includes(node.type)&&models.length&&x.output)
  return `<div class="node-reply">${speaker(t,models[0])}<p translate="no">${e(x.output)}</p></div>`;
 if(['parallel','debate'].includes(node.type)){
  const panel=t.state.panels?.[id],parts=[];
  for(const [stage,caption] of [['initial','独立分析'],['review','交叉质疑']]){
   models.forEach((mid,i)=>{
    const key=id+'-'+(i+1),reply=panel?.[stage]?.[key];
    if(reply)parts.push(`<div class="node-reply">${speaker(t,mid)}<small>${e(key)} · <span>${caption}</span></small><p translate="no">${e(reply)}</p></div>`)
   })
  }
  if(parts.length)return parts.join('')
 }
 return `<p translate="no">${e(x.output)}</p>`
}
function engineeringReply(t,key,value){
 if(t.kind==='engineering'&&['analyses','challenges','reviews'].includes(key)&&value&&typeof value==='object'){
  return Object.entries(value).map(([label,reply])=>{
   const mid=engineeringSpeaker(t.spec,label);
   return `<div class="node-reply">${mid?speaker(t,mid,label.split('·')[0]):e(label)}<pre>${e(reply)}</pre></div>`
  }).join('')
 }
 const owner=t.kind==='engineering'&&key==='changes'?engineeringSpeaker(t.spec,'工程实施'):'';
 return (owner?speaker(t,owner):'')+`<pre>${e(typeof value==='string'?value:JSON.stringify(value,null,2))}</pre>`
}
