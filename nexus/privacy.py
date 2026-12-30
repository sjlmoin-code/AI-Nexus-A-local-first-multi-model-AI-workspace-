"""Local preferences and short-lived, per-window access and approval state."""
import hashlib, hmac, json, os, re, secrets, threading, time, tempfile
from pathlib import Path
from contextlib import closing, contextmanager
from datetime import datetime
from . import vault

DEFAULT = dict(idle=0, local=False, preview=False, warn=True, period='off',
               keep=10, folder='', last=0, failure='', password='')
SENSITIVE = re.compile(r'(?i)(?:\b(?:sk-|ghp_|github_pat_|xai-|AIza)[\w-]{10,}|'
                       r'(?:密码|密钥|口令|password|api[_ -]?key|bearer|authorization|access_token)[\s:="：]+[^\s",，]{3,}|'
                       r'-----BEGIN [A-Z ]*PRIVATE KEY-----|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dx](?!\d))')


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def digest(password,salt):
    require(isinstance(password,str) and 0<len(password)<=256,'请输入密码（最多 256 个字符）')
    return hashlib.scrypt(password.encode(),salt=bytes.fromhex(salt),n=32768,r=8,p=2,maxmem=96*1024**2).hex()


def settings(root):
    f=root/'privacy.json'
    return {**DEFAULT, **(json.loads(f.read_text('utf8')) if f.exists() else {})}


def folder(root,cfg):
    path=Path(cfg['folder'] or root/'backups')
    require(path.is_absolute() and not str(path).startswith('\\\\'),'请输入本机磁盘上的绝对路径')
    if os.name=='nt':
        import ctypes
        require(ctypes.windll.kernel32.GetDriveTypeW(path.anchor) in (2,3,6),'请选择本机磁盘或移动硬盘')
    for p in (path,*path.parents):
        require(not p.is_symlink() and not p.is_junction(),'备份路径不能包含重定向目录')
    return path


def save_copy(app,directory,auto=False):
    if directory==app.data/'backups':
        directory.mkdir(parents=True,exist_ok=True)
    require(directory.is_dir(),'备份目录不可用，请检查磁盘和路径')
    name=('auto-' if auto else '')+datetime.now().strftime('%Y%m%d-%H%M%S-')+secrets.token_hex(5)+'.sqlite3'
    dst=directory/name
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        stage=Path(tmp)/name
        if vault.encrypted(app.path):
            vault.copy_as(app.path,stage,vault.key(app.data))
        else:
            with closing(vault.connect(app.path)) as src,closing(vault.connect(stage)) as out:
                src.backup(out)
                vault.verify(out)
        os.replace(stage,dst)
    return name


class Privacy:
    def __init__(self,app):
        self.app=app
        self.root=app.data
        self.cfg=settings(self.root)
        self.guard=threading.RLock()
        self.ready=threading.Condition(self.guard)
        self.sessions={}
        self.pending={}
        self.failures=0
        self.retry=self.next_check=0
        self.users=0
        self.exclusive=False
        self.away=True

    @contextmanager
    def access(self,exclusive=False):
        with self.ready:
            if exclusive:
                require(not self.exclusive,'已有操作正在进行')
                self.exclusive=True
                if not self.ready.wait_for(lambda:not self.users,2):
                    self.exclusive=False
                    self.ready.notify_all()
                    raise ValueError('请等待当前请求结束后再试')
            else:
                self.ready.wait_for(lambda:not self.exclusive)
            self.users+=1
        try:
            yield
        finally:
            with self.guard:
                self.users-=1
                if exclusive:
                    self.exclusive=False
                self.ready.notify_all()

    def write(self,cfg):
        f=self.root/'privacy.json'
        tmp=f.with_suffix('.new')
        tmp.write_text(json.dumps(cfg,ensure_ascii=False),'utf8')
        os.replace(tmp,f)
        self.cfg=cfg

    def valid(self,token,touch=False):
        with self.guard:
            if not self.cfg['password']:
                return True
            now=time.monotonic()
            if token not in self.sessions:
                return False
            if self.cfg['idle'] and now-self.sessions[token]>=60*self.cfg['idle']:
                self.sessions.pop(token)
                return False
            if touch:
                self.sessions[token]=now
            return True

    def verify(self,current):
        if self.cfg['password']:
            require(time.monotonic()>=self.retry,'尝试过于频繁，请稍后重试')
            salt,stored=self.cfg['password'].split(':')
            if not hmac.compare_digest(stored,digest(current,salt)):
                self.failures+=1
                if self.failures>=4:
                    self.retry=time.monotonic()+min(60,self.failures*2)
                raise ValueError('密码不正确')
            self.failures=0

    def unlock(self,current):
        with self.guard:
            self.verify(current)
            token=secrets.token_urlsafe(32)
            if len(self.sessions)>=64:
                self.sessions.pop(next(iter(self.sessions)))
            self.sessions[token]=time.monotonic()
            return token

    def status(self,token):
        return dict(locked=not self.valid(token),idle=self.cfg['idle'],password=bool(self.cfg['password']))

    def overview(self):
        with self.app.db() as c:
            counts=[c.execute('SELECT count(*) FROM '+t).fetchone()[0] for t in
                    ('nx_jobs',"ai_models WHERE secret IS NOT NULL OR type='custom' OR (id='codex' AND verified=1)",'nx_deliveries','nx_records')]
        cfg={**self.cfg,'password':bool(self.cfg['password'])}
        cfg.pop('owned',None)
        try:
            paths=list(folder(self.root,cfg).glob('*.sqlite3'))
            copies=len(paths)
            size=sum(p.stat().st_size for p in paths)
        except (OSError,ValueError):
            copies=size=None
        return dict(**cfg,counts=counts,encrypted=vault.encrypted(self.app.path),
                    size=sum(p.stat().st_size for p in self.root.glob('nexus.sqlite3*') if p.exists()),
                    copies=copies,backupSize=size,default=str(self.root/'backups'))

    def configure(self,b):
        with self.guard:
            cfg=self.cfg.copy()
            self.verify(b.get('current'))
            for k in ('local','preview','warn'):
                require(type(b[k]) is bool,'选项无效')
                cfg[k]=b[k]
            cfg.update(period=b['period'],keep=int(b['keep']),folder=b['folder'].strip(),idle=int(b['idle']))
            require(cfg['period'] in ('off','day','week','exit') and 1<=cfg['keep']<=500,'备份设置无效')
            require(0<=cfg['idle']<=1440,'自动锁定时间无效')
            require(type(b['password']) is bool,'请选择密码选项')
            if not b['password']:
                cfg['password']=''
            elif b.get('new') or not cfg['password']:
                require(10<=len(b['new'])<=256,'启动密码至少 10 个字符')
                salt=secrets.token_hex(16)
                cfg['password']=salt+':'+digest(b['new'],salt)
            require(not cfg['idle'] or cfg['password'],'请先开启启动密码，再启用自动锁定')
            directory=folder(self.root,cfg)
            if cfg['folder'] and cfg['folder']!=self.cfg['folder']:
                require(directory.is_dir(),'请填写已存在的本地文件夹')
                with tempfile.TemporaryFile(dir=directory):
                    pass
            if cfg['folder']!=self.cfg['folder']:
                cfg['owned']=[]
            if cfg['folder']!=self.cfg['folder'] or cfg['period']!=self.cfg['period']:
                cfg.update(last=0,failure='')
                self.next_check=0
            self.write(cfg)
            self.away=False
            self.sessions.clear()

    def auto(self,exit=False):
        now=time.time()
        if not exit and self.cfg['period']=='exit':
            if time.monotonic()-self.app.last_ping<50:
                self.away=False
            elif not getattr(self,'away',True) and not self.app.running:
                self.away=True
                self.auto(exit=True)
            return
        if not exit and now<self.next_check:
            return
        self.next_check=now+60
        with self.guard:
            cfg=self.cfg
            period=cfg['period']
            if period=='off' or (period=='exit')!=exit:
                return
            if not exit and now-cfg['last'] < (86400 if period=='day' else 604800):
                return
            try:
                directory=folder(self.root,cfg)
                name=save_copy(self.app,directory,True)
                # Only prune files tracked as our own automatic copies in this folder.
                owned=[f for f in cfg.get('owned',[]) if re.fullmatch(r'auto-\d{8}-\d{6}-[a-f0-9]{10}\.sqlite3',f)]
                owned=[name]+[f for f in owned if (directory/f).is_file()]
                for old in owned[cfg['keep']:]:
                    (directory/old).unlink(missing_ok=True)
                self.write(dict(cfg,last=now,failure='',owned=owned[:cfg['keep']]))
            except Exception:
                self.write(dict(cfg,failure='自动备份未完成，请检查磁盘、路径与写入权限'))

    def approve(self,cfg,prompt,cancelled,timeout):
        from . import providers, localqwen
        if cfg['id']=='mock':
            return
        if self.cfg['local']:
            require(cfg['type']=='custom' and cfg['base_url']==localqwen.BASE and localqwen.running(self.root),
                    '纯本地模式只允许工作台启动的本地千问')
        risk=self.cfg['warn'] and bool(SENSITIVE.search(prompt))
        if not (risk or self.cfg['preview']):
            return
        ident=secrets.token_hex(16)
        event=threading.Event()
        item=dict(id=ident,name=cfg['name'],model=cfg['model'],url=cfg['base_url'] or 'Codex CLI',
                  prompt=prompt,risk=risk)
        decision=[False]
        with self.guard:
            self.pending[ident]=(item,event,decision)
        try:
            end=time.monotonic()+min(300,timeout)
            while not event.wait(.2):
                if cancelled() or self.app.stop.is_set() or time.monotonic()>end:
                    raise providers.ProviderError('等待发送确认超时或已取消，未发送')
            if not decision[0]:
                raise providers.ProviderError('你已取消本次发送')
        finally:
            with self.guard:
                self.pending.pop(ident,None)

    def request(self,op,b):
        if op=='privacy-info':
            return self.overview()
        if op=='privacy-pending':
            with self.guard:
                return next((item for item,event,_ in self.pending.values() if not event.is_set()),None)
        if op=='privacy-answer':
            with self.guard:
                entry=self.pending.get(b['id'])
                require(entry and not entry[1].is_set(),'请求已结束')
                entry[2][0]=b.get('send') is True
                entry[1].set()
                return True
        if op=='privacy-chat':
            from . import chat,providers
            mid=b['model']
            require(mid in self.app.project(b.get('project','local'))['models'] and mid!='codex','请选择当前项目允许的非 CLI 模型')
            require(b.get('confirmed') is True,'请确认调用')
            history=b['history']
            require(1<=len(history)<=101 and len(history)%2==1,'请重新开启隐私对话')
            for index,m in enumerate(history):
                if index%2==0:
                    chat._text(m['text'])
                else:
                    require(isinstance(m['text'],str) and len(m['text'])<=150000,'回复过长，请重新开始隐私对话')
            prompt,_=chat._window(history,'',b)
            return providers.call(mid,prompt,task_id='private-'+secrets.token_hex(8),task_limit=1,timeout=180)
        with self.app.lock:
            require(not self.app.running,'请等任务结束再调整数据设置')
            if op=='privacy-save':
                self.configure(b)
                return True
            with self.guard:
                self.verify(b.get('current'))
            if op=='privacy-encrypt':
                require(type(b['enable']) is bool and b['enable']!=vault.encrypted(self.app.path),'数据库状态已变更')
                vault.replace(self.app.path,vault.key(self.root,True) if b['enable'] else '')
                return True
            if op in ('privacy-import','privacy-export'):
                import base64
                require(12<=len(b['passphrase'])<=256,'迁移密码至少 12 个字符')
                password='migration-'+hashlib.sha256(b['passphrase'].encode()).hexdigest()
                with tempfile.TemporaryDirectory(dir=self.root) as tmp:
                    file=Path(tmp)/'transfer.nexus'
                    if op=='privacy-export':
                        vault.copy_as(self.app.path,file,password,portable=True)
                        require(file.stat().st_size<=512*1024**2,'迁移包超过 512 MB，请使用本机数据库备份')
                        return base64.b64encode(file.read_bytes()).decode()
                    require(b.get('confirm')=='IMPORT','请确认迁移')
                    with self.app.db() as db:
                        require(not any(db.execute('SELECT 1 FROM '+t+' LIMIT 1').fetchone() for t in
                                ('nx_jobs','ai_calls','nx_records','ai_avatars')) and
                                not db.execute('SELECT 1 FROM ai_models WHERE secret IS NOT NULL OR revision>0').fetchone(),
                                '请在空白工作台导入，避免覆盖已有记录或账单')
                        require(not db.execute('SELECT 1 FROM nx_drafts WHERE payload IS NOT NULL LIMIT 1').fetchone(),
                                '请先保存或清空本机草稿再导入')
                    file.write_bytes(base64.b64decode(b['content'],validate=True))
                    try:
                        with vault.connect_closing(file,password) as src:
                            vault.verify(src)
                            require(not src.execute('select 1 from ai_models where secret is not null').fetchone(),'迁移包不能包含密钥')
                    except Exception:
                        raise ValueError('迁移密码错误或迁移包无效') from None
                    save_copy(self.app,folder(self.root,self.cfg))
                    vault.replace(self.app.path,vault.key(self.root) if vault.encrypted(self.app.path) else '',file,password,portable=True)
                    # Older portable backups predate draft recovery and connection status.
                    from . import providers, drafts
                    with self.app.db() as db:
                        db.executescript(drafts.SCHEMA)
                    providers.init(self.app.path)
                    providers.privacy=self
                    return True
        raise ValueError('未知隐私选项')
