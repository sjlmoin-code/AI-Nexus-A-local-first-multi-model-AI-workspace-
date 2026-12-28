'use strict';
// Public pricing is fetched by vendor, without a model ID, account ID or secret.
function modelPicker(m){
 return `<div class="model-picker">
 <div class="picker-title"><label for="model-id">模型 ID</label>
 ${m.type==='custom'?'':'<button type="button" class="catalog-refresh bare">'+icon('refresh-cw')+'更新列表</button>'}
 </div>
 <div class="picker-anchor">
 <input id="model-id" name="model" required maxlength="160" role="combobox" aria-expanded="false"
  aria-autocomplete="list" aria-controls="model-list" spellcheck="false" autocomplete="off"
  placeholder="选择、搜索或手动输入模型 ID" value="${e(m.model)}">
 <button class="model-toggle bare" type="button" aria-label="展开型号列表" aria-controls="model-list">
 ${icon('chevron-down')}</button>
 <div class="catalog-popover" hidden>
 <div class="catalog-heading"><span>模型 ID</span><span>输入 / 缓存读取 / 输出 · 每百万 Token</span></div>
 <div id="model-list" role="listbox" aria-label="供应商型号"></div>
 </div>
 </div>
 <div class="catalog-foot"><small class="model-hint" role="status"></small>
 <small class="model-count"></small></div></div>`
}
function accountButton(m){
 if(!['deepseek','openai','claude','gemini','minimax','kimi','xai','stepfun','custom'].includes(m.type))return '';
 return `<div class="account-models" hidden><button type="button" class="bare account-load">${icon('list-filter')}读取账号型号</button>
 <small class="account-info" role="status">仅在确认后向对应接口查询</small></div>`
}
function setupModelPicker(m,editor){
 const root=dlg.querySelector('.model-picker'),input=root.querySelector('[name=model]');
 const list=root.querySelector('[role=listbox]'),toggle=root.querySelector('.model-toggle');
 const popup=root.querySelector('.catalog-popover');
 const count=root.querySelector('.model-count'),hint=root.querySelector('.model-hint');
 const reloadList=root.querySelector('.catalog-refresh'),reloadPrice=dlg.querySelector('.price-refresh');
 const base=dlg.querySelector('[name=base_url]'),key=dlg.querySelector('[name=key]');
 const clear=dlg.querySelector('[name=clear_key]'),account=dlg.querySelector('.account-models');
 const custom=m.type==='custom',editing=m.id!=='new';
 const presets=S.suggested_rates[m.type]||{};
 let official=new Map(),extra=new Map(),personal=[],models=[],shown=[],active=-1,search='';
 let loading=false,supplementing=false,loaded=false,offline=false,lastApplied=null;
 let mainSeq=0,extraSeq=0,accountSeq=0,requested=false,lastLoad=0;
 const id=()=>input.value.trim();
 const address=()=>base?base.value.trim().replace(/\/+$/,''):m.base_url;
 const relevant=()=>S.models.filter(x=>x.type===m.type&&(!custom||x.base_url===address())&&x.model);
 function options(){
   const fallback=loaded?[]:[...(S.catalog_ids?.[m.type]||[]),...Object.keys(presets)];
   const ids=custom?[]:[m.model,...official.keys(),...fallback,...extra.keys()];
   models=[...new Set([...personal,...ids,...relevant().map(x=>x.model)].filter(Boolean))];
   count.textContent=loading?'正在更新型号和价格…':models.length?models.length+' 个型号':'手动输入';
   count.hidden=loaded||custom;
   hint.hidden=loading&&!loaded;
   hint.textContent=custom?'填写服务商提供的模型 ID':
     offline?'官网暂不可用，已保留可用型号。':loaded?'官网 '+official.size+' 个 · 可搜索或输入其他 ID':'可按名称搜索，也可手动输入 ID';
   if(!popup.hidden)render()
 }
 function render(){
   const prior=shown[active];
   shown=models.filter(x=>x.toLowerCase().includes(search.toLowerCase()));
   active=shown.indexOf(prior||id());
   if(active<0&&shown.length)active=0;
   list.innerHTML=shown.map((name,index)=>{
     const row=official.get(name)||extra.get(name);
     const label=personal.includes(name)?'账号':official.has(name)?'官网':extra.has(name)?'参考':'本地';
     const amount=row&&row.input_rate!=null&&row.output_rate!=null?
       row.currency+'  '+[row.input_rate,row.cache_rate??'—',row.output_rate].join(' / '):'';
     return `<div id="model-opt-${index}" role="option" data-index="${index}" aria-selected="${id()===name}" aria-label="${e(name)}">
       <span class="catalog-name">${e(name)}</span><small class="catalog-amt" title="输入 / 缓存读取 / 输出，每百万 Token">${e(amount)}</small><small>${label}</small></div>`
   }).join('')||'<small class="no-match">没有匹配的型号，可以直接输入模型 ID</small>';
   mark()
 }
 function mark(){
   list.querySelector('.highlight')?.classList.remove('highlight');
   const item=list.children[active];
   if(!item){input.removeAttribute('aria-activedescendant');return}
   item.classList.add('highlight');input.setAttribute('aria-activedescendant',item.id);
   if(item.offsetTop<list.scrollTop)list.scrollTop=item.offsetTop;
   else if(item.offsetTop+item.offsetHeight>list.scrollTop+list.clientHeight)
     list.scrollTop=item.offsetTop+item.offsetHeight-list.clientHeight
 }
 function close(){
   popup.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
   toggle.setAttribute('aria-label','展开型号列表');active=-1
 }
 function open(q=''){
   search=q;
   if(popup.hidden){
     input.setAttribute('aria-expanded','true');toggle.setAttribute('aria-label','收起型号列表');
     const box=input.getBoundingClientRect(),panel=dlg.getBoundingClientRect();
     const above=box.top-panel.top,below=panel.bottom-box.bottom,up=below<180&&above>below;
     popup.classList.toggle('up',up);list.style.maxHeight=Math.min(273,Math.max(90,(up?above:below)-42))+'px';
     popup.hidden=false
   }
   render();
   if(!custom&&(!requested||(!loading&&Date.now()-lastLoad>=600000)))load(false);
   if(!custom&&!supplementing&&!extra.size)more()
 }
 function choose(name){
   if(!name)return;
   lastApplied=null;input.value=name;editor.switchID(name);editor.expand();close();input.focus({preventScroll:true});apply()
 }
 function apply(force=false){
   if(!root.isConnected)return;
   const model=id();
   if(custom){editor.info('');return}
   if(editing&&model===m.model&&!force){
     editor.info('已保留保存的报价。点击「刷新价格」可查询并替换。');return
   }
   const row=official.get(model)||(!loading&&extra.get(model));
   if(row&&(!row.stale||!force)){
     if(lastApplied!==row||force){
       editor.quoteFrom(row,row.checked_at,force);
       lastApplied=row
     }
     return
   }
   if(loading||supplementing)editor.info('正在查询报价，可先手动填写。');
   else if(!model)editor.info('请选择型号。');
   else if(force)editor.info('未获取有效的新价格，已保留当前报价。');
   else if(Object.hasOwn(presets,model)||model===m.model)editor.info('暂用内置参考价，请核对或手动修改。');
   else editor.info('未查到该型号的公开报价，请手动填写。')
 }
 function toMap(data){
   return new Map(data.models.map(row=>[row.id,{...row,checked_at:data.checked_at,
     stale:data.stale,source:data.stale?row.source+'（上次查询）':row.source}]))
 }
 async function more(){
   const seq=++extraSeq;
   supplementing=true;
   try{
     const data=await api('catalog',{provider:m.type,supplement:true});
     if(seq===extraSeq&&root.isConnected&&data.provider===m.type)extra=toMap(data)
   }catch{ /* The public vendor list stays usable. */ }
   finally{
     if(seq===extraSeq&&root.isConnected){
       supplementing=false;options();apply()
     }
   }
 }
 async function load(refresh,replace=false){
   const seq=++mainSeq,version=editor.version(),selected=id();
   requested=loading=true;lastLoad=Date.now();
   reloadList.disabled=reloadPrice.disabled=true;
   options();apply();
   try{
     const data=await api('catalog',{provider:m.type,refresh});
     if(seq!==mainSeq||!root.isConnected||data.provider!==m.type)return;
     offline=!!data.stale;
     if(data.models.length){official=toMap(data);loaded=true}
     if(replace&&!official.has(selected)&&selected){
       const reference=await api('catalog',{provider:m.type,refresh:true,supplement:true});
       if(seq!==mainSeq||!root.isConnected||reference.provider!==m.type)return;
       if(reference.stale||!reference.models.length)offline=true;
       else{extra=toMap(reference);offline=false}
     }
   }catch{offline=true}
   finally{
     if(seq===mainSeq&&root.isConnected){
       loading=false;reloadList.disabled=reloadPrice.disabled=false;
       options();
       if(replace&&selected===id()&&version===editor.version()){
         if(offline)editor.info('价格更新失败，保留当前报价。');
         else if(!official.has(selected)&&!extra.has(selected))editor.info('未提供该型号的新报价，已保留当前值。');
         else apply(true)
       }else apply();
     }
   }
 }
 input.addEventListener('click',()=>{if(popup.hidden){input.select();open()}});
 input.addEventListener('input',()=>{
   lastApplied=null;editor.switchID(id());open(id());apply()
 });
 input.addEventListener('keydown',ev=>{
   if(ev.isComposing)return;
   if(['ArrowDown','ArrowUp'].includes(ev.key)){
     ev.preventDefault();
     if(popup.hidden)return open();
     if(shown.length)active=(active+(ev.key==='ArrowDown'?1:-1)+shown.length)%shown.length;
     mark()
   }else if(!popup.hidden&&ev.key==='Enter'){
     ev.preventDefault();if(shown[active])choose(shown[active]);else close()
   }else if(!popup.hidden&&ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();close()}
   else if(ev.key==='Tab')close()
 });
 toggle.onmousedown=ev=>ev.preventDefault();
 toggle.onclick=()=>{input.focus({preventScroll:true});if(popup.hidden)open();else close()};
 list.onmousedown=ev=>ev.preventDefault();
 list.onclick=ev=>{
   const item=ev.target.closest('[data-index]');
   if(item)choose(shown[Number(item.dataset.index)])
 };
 root.addEventListener('focusout',ev=>{if(!root.contains(ev.relatedTarget))close()});
 if(!custom){
   reloadList.onclick=()=>{close();load(true)};
   reloadPrice.onclick=()=>{
     if(editor.modified()&&!askUser('用重新查到的报价替换当前币种和单价？手动设置的汇率会保留。'))return;
     load(true,true)
   }
 }
 if(account){
   const button=account.querySelector('button'),status=account.querySelector('small');
   function reset(){
     accountSeq++;personal=[];button.disabled=false;
     account.hidden=!!clear?.checked||!(key.value.trim()||m.has_key&&!clear?.checked&&address()===m.base_url||
       custom&&/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(address()));
     status.textContent='仅在确认后向对应接口查询';options()
   }
   key.oninput=reset;if(clear)clear.onchange=reset;if(base)base.oninput=reset;
   button.onclick=async()=>{
     if(clear?.checked||custom&&(!base.value||!base.reportValidity()))return;
     const endpoint=m.type==='gemini'?'https://generativelanguage.googleapis.com/v1beta/models':address()+'/models';
     if(!askUser('将向 '+endpoint+' 查询模型列表。仅向该服务商发送对应密钥，不发送对话或调用模型。确认查询？'))return;
     const seq=++accountSeq;
     button.disabled=true;status.textContent='正在读取…';
     try{
       const ids=await api('account-models',{provider:m.type,id:m.id,key:key.value.trim(),base_url:custom?address():'',confirmed:true});
       if(seq!==accountSeq||!root.isConnected)return;
       personal=ids;status.textContent='账号返回 '+ids.length+' 个型号';options();input.focus();open()
     }catch(err){if(seq===accountSeq)status.textContent=err.message}
     finally{if(seq===accountSeq)button.disabled=false}
   };
   reset()
 }
 options();
 if(!custom&&!editing)load(false);
 else apply();
 return {pending:()=>loading&&!editor.modified()}
}

