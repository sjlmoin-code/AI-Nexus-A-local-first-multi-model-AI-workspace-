'use strict';
// The language choice and all translations stay in this browser. Rendering text
// never changes API parameters, option values, message bodies or form drafts.
const NexusLocale = (()=>{
 const choices={'zh-CN':'简体中文','zh-TW':'繁體中文',en:'English',es:'Español',ja:'日本語',ko:'한국어',fr:'Français',de:'Deutsch'};
 const key='nexus.language', codes=Object.keys(choices);
 let current=codes[0];
 try{const code=localStorage.getItem(key);if(codes.includes(code))current=code}catch{}
 const entries=new Map(),patterns=[],original=new WeakMap();
 const norm=s=>s.trim().replace(/\s+/gu,' ');
 function add(source){
   for(const line of source.trim().split(/\r?\n/)){
     if(!line.trim())continue;
     const row=line.split('|').map(v=>v.trim());
     if(row.length!==codes.length||row.some(v=>!v))throw Error('Invalid locale entry: '+row[0]);
     const id=norm(row[0]);
     if(entries.has(id))continue;
     entries.set(id,row);
     if(!/\{\d+\}/.test(id))continue;
     const parts=id.split(/\{\d+\}/),order=Array.from(id.matchAll(/\{(\d+)\}/g),m=>Number(m[1]));
     // Match fixed text exactly, avoiding backtracking on arbitrary user input.
     patterns.push({row,parts,order,weight:parts.join('').length})
   }
   patterns.sort((a,b)=>b.weight-a.weight)
 }
 function translate(s){
   if(typeof s!=='string'||current==='zh-CN'||!/[一-龥]/u.test(s))return s;
   const clean=norm(s),idx=codes.indexOf(current);
   if(entries.has(clean))return entries.get(clean)[idx];
   if(clean.length>2048)return s;
   for(const {parts,order,row} of patterns){
     if(!clean.startsWith(parts[0])||!clean.endsWith(parts.at(-1)))continue;
     const values=[];let start=parts[0].length,ok=true;
     for(let i=1;i<parts.length;i++){
       const stop=i===parts.length-1?clean.length-parts[i].length:clean.indexOf(parts[i],start);
       if(stop<start){ok=false;break}
       values[order[i-1]]=clean.slice(start,stop);
       start=stop+parts[i].length
     }
     if(ok)return row[idx].replace(/\{(\d+)\}/g,(_,i)=>values[i]??'')
   }
   return s
 }
 function localize(node,attr){
   const value=attr?node.getAttribute(attr):node.data;
   if(!value)return;
   if(attr==='title'&&node.id==='project'&&node.value!=='local')return;
   const slots=original.get(node)||{},old=slots[attr];
   const pickerLabel=!attr&&node.parentElement?.dataset.pickerLabel;
   const src=pickerLabel||(old&&value===old.rendered?old.src:value);
   if(!/[一-龥]/u.test(src))return;
   const name=!attr&&node.parentElement?.dataset.modelName;
   const result=name&&src.startsWith(name)?name+src.slice(name.length).split(' · ').map(translate).join(' · '):translate(src);
   const rendered=result===src?src:src.replace(/\S[\s\S]*\S|\S/u,()=>result);
   if(rendered!==value){
     if(attr)node.setAttribute(attr,rendered);
     else node.data=rendered
   }
   slots[attr]={src,rendered};original.set(node,slots)
 }
 const ignore='script,style,pre,code,svg,[translate="no"],.markdown,.chat-user p,.catalog-name,.model-code,.notice-row p,.model-tile strong,.member-heading strong,.pick-member span,.chat-log>.row h2,.chat-answer .row b,.thread';
 const attributes=['title','placeholder','aria-label'];
 function visit(node){
   if(node.nodeType===3){
     if(node.parentElement&&node.parentElement.tagName!=='TEXTAREA'&&!node.parentElement.closest(ignore))localize(node,'');
     return
   }
   if(node.nodeType!==1||node.closest(ignore))return;
   if(node.hasAttribute('data-role-preset')){
     if(!node.dataset.rolePreset)node.dataset.rolePreset=node.value;
     node.value=translate(node.dataset.rolePreset)
   }
   for(const attr of attributes)if(node.hasAttribute(attr))localize(node,attr);
   for(let child=node.firstChild;child;child=child.nextSibling)visit(child)
 }
 function select(id){
   return '<select data-language id="'+id+'" aria-label="界面语言" title="界面语言">'+
    Object.entries(choices).map(([code,name])=>'<option translate="no" lang="'+code+'" value="'+code+'"'+
      (current===code?' selected':'')+'>'+name+'</option>').join('')+'</select>'
 }
 function card(){
   return '<section class="card language-card"><div><h3 class="row">'+icon('languages')+
     '<label for="settings-language">界面语言</label></h3><small>仅切换界面文字，保留对话和模型名称。此浏览器会记住你的选择。</small></div>'+
     select('settings-language')+'</section>'
 }
 function apply(code){
   if(!codes.includes(code))return;
   current=code;
   document.documentElement.lang=code;
   document.querySelectorAll('[data-language]').forEach(el=>el.value=code);
   visit(document.querySelector('title'));visit(document.body);
   window.dispatchEvent(new Event('nexus-language'));
   const menu=document.querySelector('#project');
   if(menu?.selectedOptions.length)menu.title=menu.selectedOptions[0].textContent;
 }
 function start(){
   document.querySelector('#language-menu').innerHTML=icon('globe')+select('language');
   apply(current);
   document.addEventListener('change',ev=>{
     if(!ev.target.matches('[data-language]'))return;
     apply(ev.target.value);
     try{localStorage.setItem(key,current)}catch{toast('无法保存语言偏好，本次切换仍有效。')}
   });
   window.addEventListener('storage',ev=>{if(ev.key===key)apply(ev.newValue||codes[0])});
   const observer=new MutationObserver(records=>{
     for(const record of records){
       if(record.type==='childList'){
         for(const node of record.addedNodes)if(node.isConnected)visit(node)
       }else if(record.type==='characterData')visit(record.target);
       else if(!record.target.closest(ignore))localize(record.target,record.attributeName)
     }
   });
   observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:attributes})
 }
 window.addEventListener('DOMContentLoaded',start);
 return {add,card,translate,get code(){return current}}
})();
const tr=s=>NexusLocale.translate(s);
const askUser=message=>window.confirm(tr(message));
