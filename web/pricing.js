'use strict';
// The destinations never depend on form input, saved keys or custom base URLs.
const keyPortals={
 deepseek:[['DeepSeek','https://platform.deepseek.com/api_keys']],
 openai:[['OpenAI','https://platform.openai.com/api-keys']],
 gemini:[['Google AI Studio','https://aistudio.google.com/apikey']],
 qwen:[['阿里云百炼（北京）','https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key']],
 claude:[['Claude','https://platform.claude.com/keys/api-keys']],
 zhipu:[['智谱','https://bigmodel.cn/usercenter/proj-mgmt/apikeys']],
 minimax:[['MiniMax','https://platform.minimax.cn/console/keys']],
 kimi:[['Kimi','https://platform.kimi.com/console/api-keys']],
 xai:[['Grok','https://console.x.ai/team/default/api-keys']],
 stepfun:[['StepFun','https://platform.stepfun.com/interface-key']],
 custom:[['Kimi','https://platform.kimi.com/console/api-keys'],['智谱','https://bigmodel.cn/usercenter/proj-mgmt/apikeys']]
};
function apiKeyFields(m){
 const anchors=keyPortals[m.type].map(([name,url])=>{
   return `<a href="${e(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"
   title="${e(url)}" aria-label="前往${e(name)}创建 API Key（在浏览器打开）">
   <span>${m.type==='custom'?e(name):'前往官网申请密钥'}</span>${icon('external-link')}</a>`
 }).join('');
 const required=m.type!=='custom'&&m.id==='new';
 return `<div class="key-access">
 ${field('key','API Key（密钥）','','password',`autocomplete="new-password" spellcheck="false" ${required?'required':''} placeholder="${m.has_key?'已保存，留空保留原密钥':'只在此处粘贴密钥'}"`)}
 <div class="key-portal">${m.type==='custom'?'<span>常用密钥入口</span>':''}<div>${anchors}</div></div>
 </div>${m.type==='custom'?'<small>请使用与接口基址匹配的密钥。打开官网不会更改接口。</small>':''}`
}

const rateLabels={input_rate:'输入',cache_rate:'缓存读取',output_rate:'输出'};
function rateFields(m){
 const currency=m.currency||'CNY', prices=m.source_rates||m;
 const currencies=Object.fromEntries(Object.entries(S.currencies||{CNY:'人民币'}).map(([id,name])=>[id,name+' '+id]));
 return `<details class="rates-details" ${m.type==='custom'&&m.id==='new'?'open':''}>
 <summary>${icon('coins')}<span>费用设置</span><small class="rate-overview"></small><small class="rate-unit"></small></summary>
 <div class="quote-options">
 ${field('currency','报价币种',currency,currencies)}
 <label class="label fx-field"><span></span>
 <input name="fx_rate" type="number" value="${e(currency==='CNY'?1:m.fx_rate??'')}" step="any" min="0" required placeholder="自动获取或手动填写">
 </label>
 </div>
 <div class="fx-tools">
   <small class="fx-status" role="status"></small>
   <button type="button" class="fx-refresh" title="用最新参考汇率替换当前值">${icon('refresh-cw')}刷新汇率</button>
 </div>
 <div class="rates">${Object.entries(rateLabels).map(([key,label])=>
   field(key,label,prices[key]??'','number','min="0" step="any" required')).join('')}</div>
 <button type="button" class="estimate-cache bare" hidden>缺少缓存价，按输入单价估算</button>
 <div class="price-tools">
  <small class="price-status" role="status"></small>
  ${m.type==='custom'?'':'<button type="button" class="price-refresh" title="重新获取所选型号的单价">'+icon('refresh-cw')+'刷新价格</button>'}
 </div>
 <div class="rate-preview" role="status"></div>
 <small class="rate-help"></small></details>`
}
const fxSources={
 'ExchangeRate-API':link('https://www.exchangerate-api.com','Rates By Exchange Rate API'),
 Frankfurter:link('https://frankfurter.dev/','Frankfurter')
};
function setupQuoteEditor(m){
 const details=dlg.querySelector('.rates-details');
 const currency=details.querySelector('[name=currency]'),fx=details.querySelector('[name=fx_rate]');
 const fxLabel=fx.closest('label'),inputs=[...details.querySelectorAll('.rates input')];
 const preview=details.querySelector('.rate-preview'),help=details.querySelector('.rate-help');
 const overview=details.querySelector('.rate-overview');
 const tools=details.querySelector('.fx-tools'),refresh=tools.querySelector('.fx-refresh'),status=tools.querySelector('.fx-status');
 const drafts=new Map(),conversions=new Map();
 let code=currency.value,serial=0;
 const estimate=details.querySelector('.estimate-cache');
 estimate.onclick=()=>{
   const item=inputs.find(el=>el.name==='cache_rate');
   item.value=inputs.find(el=>el.name==='input_rate').value;
   item.dispatchEvent(new Event('input',{bubbles:true}));
   priceStatus.textContent='缓存读取已按普通输入单价估算，可手动修改。'
 };
 const format=new Intl.NumberFormat('zh-CN',{maximumSignificantDigits:9,useGrouping:false});
 function update(){
   const foreign=code!=='CNY';
   const pending=foreign&&refresh.disabled;
   const missing=inputs.some(el=>!el.validity.valid);
   const needFx=foreign&&!(fx.valueAsNumber>0);
   overview.classList.toggle('attention',missing||needFx&&!pending);
   overview.innerHTML=missing?'请补全单价':needFx?(pending?'正在获取汇率…':'请填写汇率'):
     inputs.map(el=>`<span>${rateLabels[el.name]} <b>${e(el.value)}</b></span>`).join(' · ');
   estimate.hidden=!(inputs[0].valueAsNumber>0&&inputs[1].value===''&&inputs[2].valueAsNumber>0);
   fx.setCustomValidity(tr(pending?'正在获取汇率，也可以手动输入':foreign&&fx.value!==''&&!(fx.valueAsNumber>0)?'汇率必须大于零':''));
   const complete=foreign&&fx.valueAsNumber>0&&inputs.every(x=>x.validity.valid&&Number.isFinite(x.valueAsNumber*fx.valueAsNumber));
   preview.hidden=!complete;
   preview.textContent=complete?'折合人民币 / 百万 Token　'+inputs.map(x=>
     rateLabels[x.name]+' ¥'+format.format(x.valueAsNumber*fx.valueAsNumber)).join(' · '):'';
 }
 function showRate(quote){
   refresh.disabled=false;
   fx.value=quote.value;
   status.classList.toggle('failed',!!quote.failed);
   status.innerHTML=e(quote.message)+(quote.source?' · '+fxSources[quote.source]:'');
   update()
 }
 async function fetchRate(force=false){
   // Invalidate pending lookups on every selection or manual edit, even USD → HKD → USD.
   const ticket=++serial,requested=code;
   const active=()=>ticket===serial&&details.isConnected&&code===requested;
   refresh.disabled=true;
   status.classList.remove('failed');
   status.textContent='正在获取参考汇率，也可手动输入';
   update();
   try{
     const result=await api('exchange',{currency:requested,refresh:force});
     if(!active())return;
     if(result.currency!==requested||!Number.isFinite(result.fx_rate)||result.fx_rate<=0||
        !Object.hasOwn(fxSources,result.source)||!result.date)throw Error('无效汇率');
     const quote={value:Number(result.fx_rate.toPrecision(7)),message:'参考汇率 · '+result.date,source:result.source,fetched:Date.now()};
     conversions.set(code,quote);
     showRate(quote)
   }catch{
     if(!active())return;
     showRate({value:fx.value,failed:true,message:fx.value?'获取失败，已保留原值，可手动修改':'获取失败，请手动填写或重试'})
   }
 }
 function unit(){
   serial++;
   const foreign=code!=='CNY';
   details.querySelector('.rate-unit').textContent=S.currencies[code]+' '+code+' / 百万 Token';
   fxLabel.hidden=tools.hidden=!foreign;
   fxLabel.querySelector('span').textContent='1 '+code+' 折合人民币（元）';
   help.textContent=foreign?'可直接修改汇率。保存后按该汇率计算人民币预算和费用。':
     '每百万 Token 的单价以供应商报价为准。仅免费本机服务可以全部填 0。';
   if(!foreign)return showRate({value:1,message:''});
   const previous=conversions.get(code);
   if(previous&&(!previous.source||Date.now()-previous.fetched<3600000))return showRate(previous);
   fx.value='';
   fetchRate()
 }
 fx.addEventListener('input',()=>{
   serial++;
   const quote={value:fx.value,message:fx.value?'手动汇率':'可手动填写或刷新汇率'};
   if(fx.value)conversions.set(code,quote);else conversions.delete(code);
   refresh.disabled=false;
   status.classList.remove('failed');
   status.textContent=quote.message
 });
 refresh.onclick=()=>fetchRate(true);
 currency.onchange=()=>{
   drafts.set(code,inputs.map(el=>el.value));
   code=currency.value;
   inputs.forEach((el,i)=>el.value=drafts.get(code)?.[i]??'');
   unit()
 };
 const priceStatus=details.querySelector('.price-status');
 const savedDrafts=new Map();
 let selected=m.model,changed=new Set(),manualCurrency=false,version=0;
 function currentDraft(){
   return {code,values:inputs.map(x=>x.value),drafts:new Map(drafts),changed:new Set(changed),manualCurrency}
 }
 function restore(draft){
   drafts.clear();
   if(draft)for(const [k,v] of draft.drafts)drafts.set(k,v);
   code=currency.value=draft?.code||'CNY';
   changed=new Set(draft?.changed);
   manualCurrency=!!draft?.manualCurrency;
   inputs.forEach((el,i)=>el.value=draft?.values[i]??'');
   unit()
 }
 function switchID(id){
   if(selected===id)return;
   if(changed.size||manualCurrency)savedDrafts.set(selected,currentDraft());
   selected=id;
   version++;
   details.open=true;
   const original=id===m.model;
   const quote=original?m.source_rates||m:S.suggested_rates[m.type]?.[id];
   const initial=quote?{code:original?m.currency||'CNY':'CNY',values:inputs.map(x=>quote[x.name]),drafts:[]}:null;
   restore(savedDrafts.get(id)||initial)
 }
 function modified(){
   return manualCurrency||changed.size>0||m.id!=='new'&&selected===m.model
 }
 function quoteFrom(row,stamp,force=false){
   if(row.id!==selected||!details.isConnected)return;
   const hasPrices=Object.keys(rateLabels).some(k=>row[k]!=null);
   const keepAll=!force&&(manualCurrency||m.id!=='new'&&selected===m.model||changed.size&&code!==row.currency);
   if(force&&hasPrices){
     changed.clear();manualCurrency=false;drafts.clear();savedDrafts.delete(selected)
   }
   if(hasPrices&&!keepAll){
     if(code!==row.currency){
       drafts.clear();
       code=currency.value=row.currency;
       unit()
     }
     for(const el of inputs)if(!changed.has(el.name))el.value=row[el.name]??'';
     update()
   }
   const missing=inputs.filter(x=>x.value==='').map(x=>rateLabels[x.name]);
   let note=missing.length?'请手填'+missing.join('、')+'单价。':'';
   if(keepAll||changed.size)note+='已保留'+(manualCurrency||changed.size?'手动填写':'保存')+'的报价。';
   if(row.input_rate===0||row.output_rate===0)note+='远程免费型号仍需设置正数预算单价才能保存。';
   const source=link(row.url.replace(/\.md(?=\?|$)/,''),row.source);
   priceStatus.innerHTML=source+' · 查询于 '+e(stamp?.replace('T',' '))+
       (row.note?'　'+row.note.split(/(?<=。)|\s+·\s+/u).map(s=>s.trim()).filter(Boolean)
         .map(part=>'<span>'+e(part)+'</span>').join(' · '):'')+note.split(/(?<=。)/u).filter(Boolean).map(text=>' <span>'+e(text)+'</span>').join('')
 }
 for(const el of inputs)el.addEventListener('input',()=>{
   version++;changed.add(el.name);
   priceStatus.textContent='已手动调整单价。刷新价格可重新采用网上报价。'
 });
 currency.addEventListener('change',()=>{
   version++;manualCurrency=true;
   priceStatus.textContent='已切换币种，请按该币种核对三项单价。'
 });
 details.addEventListener('input',update);
 details.addEventListener('invalid',()=>details.open=true,true);
 // Opening an existing configuration must not change the saved budget conversion.
 if(code!=='CNY'&&m.fx_rate>0)conversions.set(code,{value:m.fx_rate,message:'已保存的汇率，可手动修改'});
 unit()
 return {switchID,quoteFrom,modified,version:()=>version,
   info:(message)=>{priceStatus.textContent=message},
   expand:()=>{details.open=true}}
}
