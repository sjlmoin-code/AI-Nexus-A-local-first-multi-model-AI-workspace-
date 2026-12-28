'use strict';

// Only the task identity, file format and optional message index go to the
// loopback server. A local filename and save destination stay in this window.
function exportDialog(task,index=null){
 if(!task?.id)return;
 const one=index!==null;
 const choices=[
  ['docx','Word','file-text','可编辑文档'],
  ['pdf','PDF','file-check-2','适合阅读和打印'],
  ['md','Markdown','file-code-2','保留 Markdown 标记'],
  ['txt','TXT','file-type-2','纯文本']
 ];
 const extKey='nexus.export.format';
 let selected='docx';
 try{const saved=localStorage.getItem(extKey);if(choices.some(([v])=>v===saved))selected=saved}catch{}
 const title=one?'导出回答':'导出全文';
 const filename=Array.from((task.question||'AI Nexus').replace(/[\x00-\x1f<>:"/\\|?*]+/g,' ').trim()).slice(0,48).join('').replace(/[. ]+$/g,'')||'AI Nexus';
 const ordinal=one?task.state.history.slice(0,index+1).filter(x=>x.role==='assistant').length:0;
 const description=one?'只导出这条 AI 回答。':task.kind==='chat'?'包含你的提问和本次对话中的全部回答。':
   task.kind==='meeting'?(task.spec?.mode==='work'?'包含全部发言和你的补充，以及已确认的分工与工作成果。':'包含所有席位的完整发言和你的补充。'):
   task.kind==='debate'?'旧讨论只导出公开发言，匿名身份保持隐藏。':'包含任务和已生成的结果。';
 const choosePath=typeof window.showSaveFilePicker==='function';
 modal(title,`<div class="export-selection">
   <p>${description}</p><fieldset><legend>文件格式</legend>
   <div class="export-types">${choices.map(([v,label,glyph,note])=>`<label class="export-type">
     <input type="radio" name="format" value="${v}" ${selected===v?'checked':''}>
     ${icon(glyph)}<span><b>${label}</b> <small>.${v}</small><span>${note}</span></span>
   </label>`).join('')}</div></fieldset>
   <label class="label"><span>文件名</span><span class="export-name">
     <input type="text" required maxlength="120" name="filename" value="${e(filename+(one?'-'+ordinal:''))}">
     <b>.${selected}</b>
   </span></label>
   ${choosePath?check('pickFolder','导出时选择保存位置'):''}
   <small class="export-progress" role="status" aria-live="polite">默认保存到浏览器的下载目录。</small>
  </div>`,async values=>{
   const format=values.format;
   const stem=values.filename.trim().replace(/\.(docx|pdf|md|txt)$/i,'').replace(/[. ]+$/,'');
   if(!stem||/[\x00-\x1f<>:"/\\|?*]/.test(stem)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)){
    input.focus();throw Error('请使用有效的文件名。')
   }
   const name=stem+'.'+format;
   const payload={id:task.id,project:task.project||project,format};
   if(one)payload.single=index;
   const mime={docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pdf:'application/pdf',md:'text/markdown',txt:'text/plain'}[format];
   try{
    const handle=values.pickFolder?await window.showSaveFilePicker({suggestedName:name,types:[{description:format.toUpperCase(),accept:{[mime]:['.'+format]}}],excludeAcceptAllOption:true}):null;
    if(!input.isConnected)return false;
    progress.textContent='正在生成文件…';
    const res=await privacyFetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json','X-Nexus':$('meta[name=nexus-token]').content},body:JSON.stringify(payload)});
    if(!res.ok)throw Error((await res.json()).error||'文件生成失败，请重试。');
    if(res.headers.get('Content-Type')?.split(';')[0]!==mime)throw Error('文件生成失败，请重试。');
    const blob=await res.blob();
    if(!input.isConnected)return false;
    if(handle){
     const stream=await handle.createWritable();
     try{await stream.write(blob);await stream.close()}catch(err){await stream.abort().catch(()=>{});throw err}
    }else{
     const a=document.createElement('a');
     a.download=name;a.href=URL.createObjectURL(blob);
     a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    }
    try{localStorage.setItem(extKey,format)}catch{}
    if(!input.isConnected)return false;
    toast(handle?'已保存到本地':'已生成文件，请查看下载记录。')
   }catch(err){
    if(!input.isConnected||err.name==='AbortError')return false;
    progress.textContent='文件生成失败，请重试。';
    throw err
   }
  },'导出');
 const input=dlg.querySelector('[name=filename]'),progress=dlg.querySelector('.export-progress');
 dlg.querySelector('.export-types').onchange=ev=>dlg.querySelector('.export-name b').textContent='.'+ev.target.value;
 const path=dlg.querySelector('[name=pickFolder]');
 if(path)path.onchange=()=>progress.textContent=path.checked?'点击导出后选择文件夹。':'默认保存到浏览器的下载目录。'
}
