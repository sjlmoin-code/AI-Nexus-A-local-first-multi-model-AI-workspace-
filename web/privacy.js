'use strict';
NexusLocale.add(`
数据与隐私|資料與隱私|Data and privacy|Datos y privacidad|データとプライバシー|데이터 및 개인정보|Données et confidentialité|Daten und Datenschutz
立即锁定|立即鎖定|Lock now|Bloquear ahora|今すぐロック|지금 잠금|Verrouiller|Jetzt sperren
隐私对话|私密對話|Private chat|Chat privado|プライベートチャット|비공개 채팅|Discussion privée|Privater Chat
备份和导出包含个人资料。恢复备份前请停止服务，再运行 restore.cmd。|備份和匯出含個人資料。還原前請停止服務，再執行 restore.cmd。|Backups and exports contain personal data. Stop the service before running restore.cmd.|Las copias y exportaciones contienen datos personales. Detén el servicio antes de ejecutar restore.cmd.|バックアップと書き出しには個人情報が含まれます。サービスを停止してから restore.cmd を実行してください。|백업과 내보낸 파일에는 개인정보가 포함됩니다. 서비스를 중지한 후 restore.cmd를 실행하세요.|Les sauvegardes et exports contiennent des données personnelles. Arrêtez le service avant de lancer restore.cmd.|Sicherungen und Exporte enthalten persönliche Daten. Vor restore.cmd den Dienst beenden.
访问保护|存取保護|Access protection|Protección de acceso|アクセス保護|접근 보호|Protection de l’accès|Zugriffsschutz
启用启动密码|啟用啟動密碼|Require a password on startup|Pedir contraseña al iniciar|起動時にパスワードを要求|시작할 때 비밀번호 요구|Exiger un mot de passe au démarrage|Passwort beim Start verlangen
启动密码|啟動密碼|Startup password|Contraseña de inicio|起動パスワード|시작 비밀번호|Mot de passe au démarrage|Startpasswort
解锁工作台|解鎖工作台|Unlock workspace|Desbloquear|ロック解除|잠금 해제|Déverrouiller|Entsperren
自动锁定|自動鎖定|Auto-lock|Bloqueo automático|自動ロック|자동 잠금|Verrouillage automatique|Automatisch sperren
空闲分钟数|閒置分鐘數|Idle time (minutes)|Minutos de inactividad|待機時間（分）|유휴 시간(분)|Inactivité (minutes)|Inaktivität (Minuten)
开启数据库加密|開啟資料庫加密|Encrypt database|Cifrar base de datos|データベースを暗号化|데이터베이스 암호화|Chiffrer la base|Datenbank verschlüsseln
关闭数据库加密|關閉資料庫加密|Decrypt database|Descifrar base de datos|データベースを復号|데이터베이스 복호화|Déchiffrer la base|Datenbank entschlüsseln
整库已加密|已完整加密|Encrypted|Cifrada|暗号化済み|암호화됨|Chiffrée|Verschlüsselt
整库未加密|未完整加密|Unencrypted|Sin cifrar|暗号化なし|암호화 안 됨|Non chiffrée|Unverschlüsselt
发送与联网|傳送與連線|Sending and network|Envíos y conexión|送信とネットワーク|전송 및 네트워크|Envois et réseau|Versand und Netzwerk
纯本地模式|純本機模式|Local only|Solo local|ローカル限定|로컬 전용|Mode local uniquement|Nur lokal
发送前预览模型请求|傳送前預覽模型請求|Preview requests before sending|Revisar antes de enviar|送信前にリクエストを確認|전송 전 요청 확인|Vérifier les requêtes avant l’envoi|Anfragen vor dem Senden prüfen
敏感信息提醒|敏感資訊提醒|Sensitive data warnings|Alertas de datos sensibles|機密情報の警告|민감 정보 알림|Alerte de données sensibles|Vor sensiblen Daten warnen
自动备份|自動備份|Automatic backups|Copias automáticas|自動バックアップ|자동 백업|Sauvegardes automatiques|Automatische Sicherungen
备份频率|備份頻率|Backup frequency|Frecuencia|バックアップ頻度|백업 주기|Fréquence|Häufigkeit
每天|每天|Daily|A diario|毎日|매일|Tous les jours|Täglich
每周|每週|Weekly|Cada semana|毎週|매주|Chaque semaine|Wöchentlich
保留最近几份自动备份|保留最近幾份自動備份|Automatic backups to keep|Copias automáticas que conservar|自動バックアップの保存数|자동 백업 보관 개수|Sauvegardes à conserver|Anzahl der Sicherungen
备份文件夹（留空使用默认位置）|備份資料夾（留空使用預設位置）|Backup folder (blank for default)|Carpeta de copias (vacía por defecto)|バックアップ先（空欄で既定値）|백업 폴더(비우면 기본값)|Dossier (vide par défaut)|Sicherungsordner (leer für Standard)
数据迁移|資料移轉|Data migration|Migración de datos|データ移行|데이터 이전|Transfert de données|Datenübertragung
导出迁移包|匯出移轉檔|Export transfer file|Exportar paquete|移行ファイルの書き出し|이전 파일 내보내기|Exporter une archive|Transferdatei exportieren
导入迁移包|匯入移轉檔|Import transfer file|Importar paquete|移行ファイルの読み込み|이전 파일 가져오기|Importer une archive|Transferdatei importieren
发送预览|傳送預覽|Review before sending|Revisar envío|送信内容の確認|전송 미리 보기|Aperçu avant envoi|Sendevorschau
取消发送|取消傳送|Cancel send|Cancelar envío|送信を取り消す|전송 취소|Annuler l’envoi|Senden abbrechen
确认发送|確認傳送|Confirm send|Confirmar envío|送信する|전송 확인|Confirmer l’envoi|Senden bestätigen
`);
let privacySession='', privacyActive=false, privacyTimeout=0, privacyLast=0;
async function privacyFetch(url,options){
 options.headers['X-Session']=privacySession;
 const r=await fetch(url,options);
 if(r.status===401)privacyHide();
 return r
}
function privacyHide(){
 document.documentElement.style.visibility='hidden';
 location.reload()
}
async function privacyBoot(){
 try{
  const state=$('meta[name=nexus-locked]')?.content==='yes'?await api('privacy-status'):{locked:false,password:false,idle:0};
  if(state.locked){
   const screen=document.createElement('section');
   screen.id='privacy-screen';
   screen.innerHTML=`<form class="card stack"><img src="/nexus.svg" width="42" alt=""><h1>AI Nexus</h1>
    ${field('password','启动密码','','password','required maxlength="256" autocomplete="current-password"')}
    <small role="alert"></small><button class="primary">解锁工作台</button></form>`;
   document.body.append(screen);
   screen.querySelector('input').focus();
   await new Promise(resolve=>screen.querySelector('form').onsubmit=async ev=>{
    ev.preventDefault();
    try{
     privacySession=await api('privacy-unlock',{password:screen.querySelector('input').value});
     screen.remove();resolve()
    }catch(err){screen.querySelector('small').textContent=err.message}
   })
  }
  privacyActive=state.password;
  privacyTimeout=state.idle*60000;
  privacyLast=Date.now();
  let touch=0;
  for(const kind of ['pointerdown','pointermove','keydown','wheel','touchstart'])window.addEventListener(kind,ev=>{
   if(!ev.isTrusted||!privacyActive||!privacyTimeout)return;
   if(Date.now()-privacyLast>=privacyTimeout){privacyHide();return}
   privacyLast=Date.now();
   if(privacyLast-touch>=2500){
    touch=privacyLast;api('privacy-touch').catch(()=>{})
   }
  },{capture:true,passive:true});
  setInterval(()=>{
   if(privacyActive&&privacyTimeout&&Date.now()-privacyLast>=privacyTimeout)privacyHide()
  },500);
  await boot();
  document.addEventListener('visibilitychange',()=>{
   if(!document.hidden&&privacyActive&&privacyTimeout&&Date.now()-privacyLast>=privacyTimeout)privacyHide()
  })
 }catch(err){document.body.textContent=err.message+' · 请刷新工作台'}
}
let privacyChecking=false;
async function privacyQueue(){
 if(privacyChecking||document.hidden)return;
 privacyChecking=true;
 try{
  const item=await api('privacy-pending');
  if(!item)return;
  const d=document.createElement('dialog');
  d.className='wide';
  d.innerHTML=`<form method="dialog" class="stack"><h2>发送预览</h2>
   ${item.risk?'<b class="privacy-alert">可能含有密钥、密码或个人信息，请检查后再发送。</b>':''}
   <strong translate="no">${e(item.name)} · ${e(item.model)}</strong>
   <small translate="no">${e(item.url)}</small>
   <div class="privacy-text" translate="no">${e(item.prompt)}</div>
   <small>仅展示本次交给模型的提示内容，不显示身份验证请求头。超时将取消。</small>
   <div class="row"><button value="cancel" autofocus>取消发送</button><div class="space"></div><button value="send" class="primary">确认发送</button></div></form>`;
  document.body.append(d);
  d.showModal();
  const check=setInterval(async()=>{
   try{if((await api('privacy-pending'))?.id!==item.id)d.close()}catch{d.close()}
  },1500);
  await new Promise(resolve=>d.onclose=resolve);
  clearInterval(check);d.remove();
  await api('privacy-answer',{id:item.id,send:d.returnValue==='send'})
 }catch{}finally{privacyChecking=false}
}
const privacySize=n=>n==null?'—':(n/1048576).toFixed(2)+' MB';
const currentField=x=>x.password?field('current','当前启动密码','','password','required autocomplete="current-password"'):'';
async function privacyAction(a,v){
 if(a==='privacyChat')return privateChat(v);
 const x=await api('privacy-info');
 if(a==='privacyDrafts')return draftStore.options(x);
 if(a==='privacyLock'){
  if(!x.password){await privacyAction('privacy');return toast('请先启用启动密码')}
  await draftStore.flush();await api('privacy-lock');return privacyHide()
 }
 if(a==='privacyCipher'){
  modal(x.encrypted?'关闭数据库加密':'开启数据库加密',`<p>${x.encrypted?'当前数据库将转换为普通 SQLite 文件。':'使用 SQLCipher 加密当前数据库和以后的数据库备份。密钥由当前 Windows 账户保护，请保留 data/database.dpapi。重装系统前请导出迁移包。'}</p>
   <small>已有备份、导出文件、工程目录和浏览器偏好不会改变。请先备份，转换时不要退出。</small>${currentField(x)}`,async b=>{
    await api('privacy-encrypt',{...b,enable:!x.encrypted});await privacyAction('privacy');return false
   },'确认转换');return
 }
 if(a==='privacyOut'||a==='privacyIn'){
  const importing=a==='privacyIn';
  modal(importing?'导入迁移包':'导出迁移包',`<small>只迁移数据库内容。API Key 栏、启动密码、浏览器设置和工程目录不随包转移。请勿遗忘迁移密码。</small>
   ${currentField(x)}${field('passphrase','迁移密码（至少 12 个字符）','','password','required minlength="12" maxlength="256" autocomplete="off"')}
   ${importing?`<input type="file" accept=".nexus" required><small>仅在空白工作台导入本人可信的迁移包，最大 512 MB。将先备份当前数据库。导入后请核对授权并重新配置密钥、预算。输入 IMPORT 确认。</small>${field('confirm','确认导入')}`:field('repeat','再次输入迁移密码','','password','required autocomplete="off"')}`,async b=>{
    if(importing){
     const f=dlg.querySelector('[type=file]').files[0];
     if(f.size>512*1024**2)throw Error('迁移包超过 512 MB');
     const reader=new FileReader();
     b.content=await new Promise((ok,no)=>{reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=()=>no(Error('文件读取失败'));reader.readAsDataURL(f)});
     await draftStore.flush();await api('privacy-import',b);location.reload()
    }else{
     if(b.repeat!==b.passphrase)throw Error('两次迁移密码不一致');
     const content=await api('privacy-export',b);
     const url=URL.createObjectURL(new Blob([Uint8Array.fromBase64(content)],{type:'application/octet-stream'}));
     const link=document.createElement('a');link.href=url;link.download='AI-Nexus-'+Date.now()+'.nexus';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
    }
   },importing?'确认导入':'下载加密迁移包');return
 }
 const metrics=['历史记录','模型配置','交付文件','项目与资料','数据库大小','备份数量','备份大小'];
 const values=[...x.counts,privacySize(x.size),x.copies??'—',privacySize(x.backupSize)];
 modal('数据与隐私',`<div class="privacy-stats">${metrics.map((m,i)=>`<div><small>${m}</small><strong>${values[i]}</strong></div>`).join('')}</div>
 <div class="privacy-grid">
 <section class="stack"><h3>${icon('shield-check')}访问保护</h3>
 <div class="row">${btn('privacyDrafts','本机草稿','notebook-pen')}</div>
 ${check('password','启用启动密码',x.password)}
 <div id="privacy-secret" class="stack">${field('new',x.password?'新密码（留空保持原密码）':'设置密码（至少 10 个字符）','','password','minlength="10" maxlength="256" autocomplete="new-password"')}
 ${field('repeat','再次输入密码','','password','autocomplete="new-password"')}
 ${check('auto','自动锁定',!!x.idle)}
 <div id="privacy-delay">${field('minutes','空闲分钟数',x.idle||10,'number','min="1" max="1440" required')}</div>
 <small>锁定会关闭当前页面，未保存的输入将丢失。已授权的后台任务可继续。</small></div>
 <div class="row">${badge(x.encrypted?'整库已加密':'整库未加密',x.encrypted?'green':'')}${btn('privacyCipher',x.encrypted?'关闭数据库加密':'开启数据库加密','database')}</div>
 <small>启动密码控制工作台访问，整库加密单独开启。API Key 始终由 Windows 加密保护。</small></section>
 <section class="stack"><h3>${icon('send')}发送与联网</h3>
 ${check('local','纯本地模式',x.local)}
 <small>仅使用内置本地千问或演练模型。阻止云端模型、联网查询、外链和工程测试进程。</small>
 ${check('preview','发送前预览模型请求',x.preview)}
 ${check('warn','敏感信息提醒',x.warn)}
 <small>发给模型前检查常见密钥、密码及部分个人号码。可能漏检。无人值守任务遇到确认会等待，超时取消。</small>
 ${btn('privacyChat','隐私对话','eye-off')}</section>
 <section class="stack"><h3>${icon('database-backup')}自动备份</h3>
 ${field('period','备份频率',x.period,{off:'关闭',day:'每天',week:'每周',exit:'关闭工作台或后台服务时'})}
 ${field('keep','保留最近几份自动备份',x.keep,'number','required min="1" max="500"')}
 ${field('folder','备份文件夹（留空使用默认位置）',x.folder,'text','placeholder="'+e(x.default)+'"')}
 <small>输入已存在的本机文件夹完整路径。手动备份始终保留。服务运行时检查备份周期。</small>
 <small>${e(x.failure||(x.last?'上次自动备份 '+new Date(x.last*1000).toLocaleString():'尚无自动备份'))}</small></section>
 <section class="stack"><h3>${icon('folder-sync')}数据迁移</h3>
 <small>更换电脑或重装系统前导出加密迁移包。请另存工程文件，妥善保存迁移密码。</small>
 <div class="row">${btn('privacyOut','导出迁移包','download')}${btn('privacyIn','导入迁移包','upload')}</div>
 <small>仅在空白工作台导入。迁移后重新填写 API Key。</small>
 <small>请先保存修改，再打开其他操作。</small></section></div>${currentField(x)}`,async b=>{
  if(b.password&&(b.new!==b.repeat||(!x.password&&!b.new)))throw Error('请输入一致的启动密码');
  b.idle=b.password&&b.auto?Number(b.minutes):0;
  await draftStore.flush();await api('privacy-save',b);
  if(b.password||x.password)return privacyHide();
  toast('数据与隐私设置已保存')
 },'保存设置',true);
 const f=dlg.querySelector('form'),p=f.elements;
 function toggle(){
  $('#privacy-secret').hidden=!p.password.checked;
  $('#privacy-delay').hidden=!p.auto.checked;
  p.minutes.disabled=!p.password.checked||!p.auto.checked;
  p.new.disabled=p.repeat.disabled=!p.password.checked
 }
 p.password.onchange=p.auto.onchange=toggle;toggle()
}
function privateChat(mid){
 const models=availableModels().filter(m=>m.id!=='codex'&&m.enabled);
 if(!models.length)return toast('请先接入当前项目可用的对话模型');
 const choices=Object.fromEntries(models.map(m=>[m.id,modelTitle(m)]));
 const history=[];
 modal('隐私对话',`<small>关闭后不保留正文。费用和用量会记账，云端服务商仍可能保留请求。每次上限 ¥1，最多 51 次提问。</small>
 <select name="model" data-model-picker>${opts(choices,mid)}</select><div class="privacy-text" translate="no"></div>
 <textarea name="question" required maxlength="24000" rows="3" placeholder="输入问题" autocomplete="off"></textarea>`,async b=>{
  const form=dlg.querySelector('form'),q=form.elements.question,log=form.querySelector('.privacy-text');
  const id=form.elements.model.value;
  const text=q.value;
  if(!text.trim()||history.length>=102)throw Error('请输入问题或重新开启隐私对话');
  if(id!=='mock'&&!askUser('确认向所选模型发送本次隐私对话的上下文？每次预算上限 ¥1。'))return false;
  form.elements.model.disabled=true;q.disabled=true;
  const next=[...history,{role:'user',text}];
  try{
   const answer=await api('privacy-chat',{model:id,project,confirmed:true,history:next});
   history.push(next.at(-1),{role:'assistant',text:answer});
   const reply=document.createElement('div');
   reply.innerHTML=`<p>${e(text)}</p><strong class="row">${profileIcon(models.find(m=>m.id===id))}${e(choices[id])}</strong><p>${e(answer)}</p>`;
   log.append(reply);log.scrollTop=log.scrollHeight;q.value=''
  }finally{q.disabled=false;q.focus()}
  return false
 },'发送',true)
}
