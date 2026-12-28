'use strict';
window.appearanceSettings=(()=>{
 const key='nexus.appearance',root=document.documentElement;
 // Name, canvas, sidebar, accent, primary text, panel
 const themes={
   default:['默认配色','#ffffff','#f8faf9','#007663','#172c2a','#ffffff'],
   white:['纯白','#ffffff','#ffffff','#30343b','#161719','#ffffff'],
   black:['纯黑','#000000','#0e0f11','#87e2ca','#f2f5f6','#161719'],
   rose:['浅红','#fff5f5','#fbe8ea','#ab334c','#462329','#fffcfc'],
   orange:['浅橙','#fff6ed','#feead8','#a54b11','#432b1e','#fffcf8'],
   blue:['浅蓝','#f2f8ff','#e4effc','#245fa3','#172d49','#fcfdff'],
   sage:['浅绿','#f2faf5','#e3f2e8','#286d49','#193a2b','#fbfffd'],
   violet:['浅紫','#f8f5ff','#eee7fb','#6b49a9','#342449','#fefcff'],
   sand:['米黄','#fffaeb','#f7efd8','#815d12','#3f3521','#fffdf6']
 };
 function read(){
   let x;
   try{x=JSON.parse(localStorage.getItem(key))}catch{}
   return {theme:typeof x?.theme==='string'&&Object.hasOwn(themes,x.theme)?x.theme:'default',
     ink:typeof x?.ink==='string'&&/^#[\da-f]{6}$/i.test(x.ink)?x.ink:'',
     size:[14,15,16,18,20].includes(x?.size)?x.size:15}
 }
 const rgb=color=>color.slice(1).match(/../g).map(c=>parseInt(c,16));
 function mix(a,b,t){
   const y=rgb(b);
   return '#'+rgb(a).map((x,i)=>Math.round(x*(1-t)+y[i]*t).toString(16).padStart(2,'0')).join('')
 }
 function light(color){
   const c=rgb(color).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
   return c[0]*.2126+c[1]*.7152+c[2]*.0722
 }
 function readable(ink,surface,dark){
   const bg=light(surface)+.05;
   for(let i=0;i<=100;i++){
     const adjusted=mix(ink,dark?'#ffffff':'#000000',i/100),fg=light(adjusted)+.05;
     if(Math.max(fg,bg)/Math.min(fg,bg)>=4.5)return adjusted
   }
   return dark?'#ffffff':'#000000'
 }
 function apply({theme,ink,size}){
   const [,bg,nav,accent,text,panel]=themes[theme],dark=theme==='black';
   const neutral=dark?'#ffffff':'#000000',tint=mix(panel,accent,dark ? .16 : .11);
   const against=[bg,nav,tint].sort((a,b)=>(dark?-1:1)*(light(a)-light(b)))[0];
   const primary=readable(ink||text,against,dark);
   const tokens={bg,nav,panel,soft:mix(panel,text,.055),hover:mix(panel,text,.09),
     line:mix(panel,text,.14),control:mix(panel,text,.25),text:primary,
     body:readable(mix(primary,panel,.11),against,dark),
     muted:readable(mix(primary,panel,.34),against,dark),dim:mix(primary,panel,.42),
     mint:accent,'mint-strong':mix(accent,neutral,.2),tint,'accent-line':mix(panel,accent,.32)};
   // Restore the original workspace palette when the default preset is selected.
   for(const [name,value] of Object.entries(tokens)){
     if(theme!=='default'||(ink&&['text','body','muted','dim'].includes(name)))root.style.setProperty('--'+name,value);
     else root.style.removeProperty('--'+name)
   }
   root.dataset.theme=theme;
   root.style.setProperty('--reading-size',size+'px');
   root.toggleAttribute('data-reading',size!==15);
   root.toggleAttribute('data-palette',theme!=='default'||!!ink);
   document.querySelector('meta[name=theme-color]').content=bg;
   document.querySelector('meta[name=color-scheme]').content=dark?'dark':'light';
   return primary
 }
 let saved=read();
 apply(saved);
 window.addEventListener('storage',ev=>{
   if(ev.key===key||ev.key===null){saved=read();if(!document.querySelector('#appearance'))apply(saved)}
 });
 return function appearanceSettings(){
   let draft={...saved};
   const cards=Object.entries(themes).map(([id,[name,bg,nav,accent,text,panel]])=>
     `<button type="button" data-palette-id="${id}" style="--sample:${bg};--bar:${nav};--spot:${accent};--letter:${text};--tile:${panel}">
       <span class="palette-scene" aria-hidden="true"><i></i><b>Aa</b>${icon('check')}</span><span>${name}</span>
     </button>`).join('');
   modal('外观与配色',`<section id="appearance">
     <div class="palette-grid">${cards}</div>
     <div class="row appearance-controls">
       <label class="row"><b>文字颜色</b><input type="color" id="appearance-ink"></label>
       <button type="button" id="appearance-auto" class="bare">跟随主题</button>
       <div class="space"></div>
       <label class="row"><span>阅读字号</span><select id="appearance-size">${[14,15,16,18,20].map(x=>`<option value="${x}">${x} px</option>`).join('')}</select></label>
     </div>
     <div class="appearance-preview"><b>文字预览</b><span id="appearance-actual" translate="no"></span>
       <small>对比度不足时会自动调整文字明暗。设置保存在当前浏览器。</small></div>
     <button type="button" id="appearance-default" class="bare">${icon('rotate-ccw')}恢复默认外观</button>
   </section>`,()=>{
     try{localStorage.setItem(key,JSON.stringify(draft))}
     catch{toast('无法保存外观，当前浏览器禁用了本地存储。');return false}
     saved=draft
   },'保存设置');
   const box=$('#appearance'),ink=$('#appearance-ink'),size=$('#appearance-size');
   function preview(){
     const actual=apply(draft);
     const wanted=draft.ink||themes[draft.theme][4];
     if(ink.value!==wanted)ink.value=wanted;
     size.value=String(draft.size);
     for(const card of box.querySelectorAll('[data-palette-id]'))card.setAttribute('aria-pressed',card.dataset.paletteId===draft.theme);
     $('#appearance-auto').setAttribute('aria-pressed',!draft.ink);
     $('#appearance-actual').textContent=(actual===wanted?'':wanted+' → ')+actual
   }
   box.querySelector('.palette-grid').onclick=ev=>{
     const card=ev.target.closest('[data-palette-id]');
     if(card){draft.theme=card.dataset.paletteId;preview()}
   };
   ink.oninput=()=>{draft.ink=ink.value;preview()};
   size.onchange=()=>{draft.size=Number(size.value);preview()};
   $('#appearance-auto').onclick=()=>{draft.ink='';preview()};
   $('#appearance-default').onclick=()=>{draft={theme:'default',ink:'',size:15};preview()};
   function restore(){
     if(dlg.open&&box.isConnected)return;
     dlg.removeEventListener('close',restore);
     if(!$('#appearance'))apply(saved)
   }
   dlg.addEventListener('close',restore);
   preview()
 }
})();
