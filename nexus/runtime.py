"""SQLite-backed cooperative scheduler. Exactly one service instance per database."""
import calendar, datetime as dt, json, os, re, sqlite3, threading, time, uuid, math
from pathlib import Path
from contextlib import contextmanager, nullcontext
from . import knowledge, providers, debate, engineering, chat, agent, meeting, chimes

from . import library, deliver, languages, drafts

ROOT=Path(__file__).resolve().parents[1]
def pack(x):
    return json.dumps(x, ensure_ascii=False,allow_nan=False,separators=(',',':'))

def now():
    return dt.datetime.now().isoformat(timespec='seconds')

def uid():
    return uuid.uuid4().hex[:16]

def clean(s):
    return re.sub(r'(?i)(sk-[\w-]{6,}|AIza[\w-]{12,}|(?:api[_ -]?key|bearer|authorization)[\s:="]+[\w.-]+)','[已遮盖]',str(s))[:700]

def require(test, message):
    if not test:
        raise ValueError(message)

SCHEMA="""
CREATE TABLE IF NOT EXISTS nx_records(id TEXT PRIMARY KEY,kind TEXT,updated TEXT,body TEXT);
CREATE TABLE IF NOT EXISTS nx_jobs(
 id TEXT PRIMARY KEY,kind TEXT,project TEXT,question TEXT,status TEXT,priority INTEGER,created TEXT,
 updated TEXT,spec TEXT,state TEXT,result TEXT,progress INTEGER DEFAULT 0,error TEXT DEFAULT '',
 cursor INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS nx_removed_models(
 id TEXT PRIMARY KEY,name TEXT,type TEXT,model TEXT,category TEXT);
CREATE TABLE IF NOT EXISTS nx_floor(job TEXT PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nx_commands(id INTEGER PRIMARY KEY AUTOINCREMENT,job TEXT,body TEXT);
CREATE TABLE IF NOT EXISTS nx_events(id INTEGER PRIMARY KEY AUTOINCREMENT,job TEXT,stamp TEXT,kind TEXT,body TEXT);
CREATE INDEX IF NOT EXISTS ix_events ON nx_events(job,id);
CREATE INDEX IF NOT EXISTS nx_queue_order ON nx_jobs(priority DESC,created) WHERE status='queued';
CREATE INDEX IF NOT EXISTS nx_project_jobs ON nx_jobs(project,updated DESC);
CREATE INDEX IF NOT EXISTS nx_job_commands ON nx_commands(job,id);
CREATE INDEX IF NOT EXISTS nx_schedule_order ON nx_records(updated DESC) WHERE kind='schedule';
CREATE TABLE IF NOT EXISTS nx_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,stamp TEXT,action TEXT,ref TEXT);
CREATE TABLE IF NOT EXISTS nx_notification_prefs(
 id INTEGER PRIMARY KEY CHECK(id=1), message INTEGER NOT NULL, sound INTEGER NOT NULL, chat INTEGER NOT NULL);
INSERT OR IGNORE INTO nx_notification_prefs(id,message,sound,chat) VALUES(1,1,1,0);
CREATE TABLE IF NOT EXISTS nx_chime(
 id INTEGER PRIMARY KEY CHECK(id=1), attention INTEGER NOT NULL DEFAULT 0, pcm BLOB);
INSERT OR IGNORE INTO nx_chime(id) VALUES(1);
CREATE TABLE IF NOT EXISTS nx_notifications(
 id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, kind TEXT NOT NULL,
 stamp TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS nx_meta(version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO nx_meta VALUES (1);
""" + library.SCHEMA + deliver.SCHEMA + drafts.SCHEMA
NOTIFY_KINDS=frozenset(('agent','debate','meeting','workflow','engineering','rollback'))
NOTIFICATION_LIMIT=50


def _notification_prefs(c):
    row=c.execute('SELECT message,sound,chat FROM nx_notification_prefs WHERE id=1').fetchone()
    prefs={key:bool(row[key]) for key in row.keys()}
    attention,size=c.execute('SELECT attention,length(pcm) FROM nx_chime WHERE id=1').fetchone()
    if attention:
        prefs['attention']=True
    if size:
        prefs['seconds']=round(size/(chimes.RATE*2),2)
    return prefs


def _notify(c,job,kind,stamp,event=None):
    """Run inside the transaction changing this job. Defer sound until commit."""
    if kind not in NOTIFY_KINDS and kind!='chat':
        return False
    prefs=_notification_prefs(c)
    if event in ('paused','failed') and not prefs.get('attention'):
        return False
    if kind=='chat' and not prefs['chat']:
        return False
    if prefs['message']:
        c.execute('INSERT INTO nx_notifications(job,kind,stamp) VALUES(?,?,?)',(job,event or kind,stamp))
        c.execute('''DELETE FROM nx_notifications WHERE id <= (
                     SELECT id FROM nx_notifications ORDER BY id DESC LIMIT 1 OFFSET ?)''',
                  (NOTIFICATION_LIMIT,))
    return prefs['sound']


class Halt(BaseException):
    pass


class Context:
    def __init__(self, service, task):
        self.service,self.id,self.spec,self.state,self.cursor=service,task['id'],task['spec'],task['state'],task['cursor']
        self.project=service.project(self.spec['project_id'])
        self.data,self.root=service.data,ROOT
        self.deadline=time.monotonic()+min(7200,max(15,int(self.spec.get('timeout',900))))
        self.progress=task['progress']
        self.kind=task['kind']
        self.stopped=threading.Event()

    def check(self):
        if self.stopped.is_set():
            raise Halt()
        if time.monotonic()>self.deadline:
            self.stopped.set()
            self.service.status(self.id,'paused','已达运行时限，确认后可继续')
            raise Halt()

    def save(self,progress):
        self.progress=int(progress)
        with self.service.db() as c:
            c.execute("UPDATE nx_jobs SET state=?,progress=?,cursor=?,updated=? WHERE id=? AND status IN ('running','paused')",
                      (pack(self.state),self.progress,self.cursor,now(),self.id))

    def pause(self,reason):
        self.save(self.progress)
        self.service.status(self.id,'paused',reason)
        raise Halt()

    def commands(self):
        with self.service.db() as c:
            rows=c.execute('SELECT * FROM nx_commands WHERE job=? AND id>? ORDER BY id',(self.id,self.cursor)).fetchall()
        if rows:
            self.cursor=rows[-1]['id']
        return [json.loads(r['body']) for r in rows]

    def emit(self,kind,data):
        if kind=='message':
            data={'seat':data.get('seat'),'id':data.get('id')}
        with self.service.db() as c:
            c.execute('INSERT INTO nx_events(job,stamp,kind,body) VALUES(?,?,?,?)',(self.id,now(),kind,pack(data)))

    def memories(self,model_ids):
        if self.kind=="debate" and self.spec.get("memory_ids"):
            # Legacy debates have no access-approval stage.
            require(all(providers.profile(mid)["permissions"]["tools"]["materials"]=="allow"
                        for mid in model_ids),"请通过新建讨论确认资料权限。")
        selected=self.spec.get("memory_ids")
        if not selected:
            return []
        # Fetch only selected documents. retrieve still checks project, expiry and model access.
        with self.service.db() as db:
            records=[json.loads(r[0]) for r in db.execute("""
                SELECT body FROM nx_records
                WHERE id IN (SELECT value FROM json_each(?)) AND kind IN ('doc','memory')
                ORDER BY updated DESC""",(pack(selected),))]
        return knowledge.retrieve(records,self.spec,model_ids)

    def search(self,query):
        self.check()
        require(self.spec.get('network') is True,'请先明确允许本次联网检索')
        self.service.audit('联网检索',self.id)
        return knowledge.search(query,self.spec.get('engine','web'))

    def call(self,model_id,prompt,*,seat='',thinking=False,cwd=None):
        self.check()
        require(model_id in self.project['models'],'项目未授权此模型')
        require(cwd is None,'只允许无工具模型调用')
        if model_id=='custom' or model_id.startswith('custom_'):
            from . import localqwen
            cfg=providers.profile(model_id)
            if (cfg['model'],cfg['base_url'])==(localqwen.MODEL,localqwen.BASE):
                if not localqwen.running(self.data):
                    raise providers.ProviderError('请在「模型使用」的「接入选项」启动本地千问，然后恢复')
        require(model_id in ('mock','codex') or self.spec.get('paid') is True,'未确认本任务付费接口使用')
        if self.kind in ('debate','meeting') and self.state.get('active_memories'):
            used=set(m['id'] for m in self.state['active_memories'])
            allowed={m['id'] for m in self.memories([model_id])}
            require(used<=allowed,'原资料授权已变化，请新建讨论')
        limit=float(self.spec.get('budget',1))
        tokens=int(self.spec.get('tokens',{'eco':1200,'balanced':2400,'high':4096}.get(self.spec.get('quality'),2400)))
        key=uid()
        self.emit('start',{'seat':seat,'key':key})
        def cancelled():
            return self.stopped.is_set() or time.monotonic()>self.deadline
        buf=[]
        last=time.monotonic()
        def push(text='',force=False):
            nonlocal last
            buf.append(text)
            if force or time.monotonic()-last>.15:
                if any(buf):
                    self.emit('delta',{'seat':seat,'key':key,'text':''.join(buf)})
                buf.clear()
                last=time.monotonic()
        try:
            return providers.call(model_id,prompt,task_id=self.id,task_limit=limit,
                max_tokens=max(128,min(tokens,8192)),timeout=max(1,min(300,int(self.deadline-time.monotonic()))),
                emit=push,cancelled=cancelled,cwd=None,thinking=thinking)
        finally:
            push(force=True)
            self.emit('end',{'seat':seat,'key':key})
            self.check()


class Service:
    def __init__(self,data):
        self.data=Path(data)
        self.data.mkdir(exist_ok=True,parents=True)
        self.path=self.data/'nexus.sqlite3'
        from .privacy import Privacy
        self.privacy=Privacy(self)
        self.stop=threading.Event()
        self.lock=threading.RLock()
        self.running={}
        self.on_chime=None
        self.last_ping=time.monotonic()
        self.last_schedule=0
        with self.db() as c:
            c.execute('PRAGMA journal_mode=WAL')
            c.executescript(SCHEMA)
            c.execute("UPDATE nx_jobs SET status='paused',error='服务重启，已保留检查点，请手动恢复' WHERE status IN ('queued','running')")
        providers.init(self.path)
        providers.privacy=self.privacy
        self.audit('服务初始化')

    @contextmanager
    def db(self):
        from .vault import connect
        c=connect(self.path,rows=True)
        try:
            with c:
                yield c
        finally:
            c.close()

    def audit(self,action,ref=''):
        with self.db() as c:
            c.execute('INSERT INTO nx_audit(stamp,action,ref) VALUES(?,?,?)',(now(),clean(action),clean(ref)))

    def set_notifications(self,body):
        keys={'message','sound','chat'}
        require(isinstance(body,dict) and keys<=set(body)<=keys|{'attention','pcm'}
                and all(isinstance(body[key],bool) for key in body if key!='pcm'),'提醒设置无效')
        pcm=chimes.decode(body.get('pcm'))
        with self.db() as c:
            c.execute('UPDATE nx_notification_prefs SET message=?,sound=?,chat=? WHERE id=1',
                      (body['message'],body['sound'],body['chat']))
            if 'attention' in body:
                c.execute('UPDATE nx_chime SET attention=? WHERE id=1',(body['attention'],))
            if 'pcm' in body:
                c.execute('UPDATE nx_chime SET pcm=? WHERE id=1',(pcm,))
            return _notification_prefs(c)

    def _ring(self):
        if self.on_chime is not None:
            try:
                self.on_chime()
            except Exception:
                pass  # A playback error must never change a committed job.

    def read_notifications(self,body):
        require(isinstance(body,dict) and set(body) in ({'id'},{'through'}),'请指定一条提醒或已读截止编号')
        value=next(iter(body.values()))
        require(type(value) is int and 0<value<2**63,'提醒编号无效')
        with self.db() as c:
            if 'id' in body:
                c.execute('UPDATE nx_notifications SET read=1 WHERE id=?',(value,))
            else:
                # Only acknowledge items at or below the last ID visible to this client.
                c.execute('UPDATE nx_notifications SET read=1 WHERE id<=?',(value,))
        return {'ok':True}

    def records(self):
        with self.db() as c:
            return [json.loads(r[0]) for r in c.execute('SELECT body FROM nx_records ORDER BY updated DESC')]

    def _record_by_id(self,key):
        require(isinstance(key,str),'记录编号无效')
        with self.db() as c:
            row=c.execute('SELECT body FROM nx_records WHERE id=?',(key,)).fetchone()
        return json.loads(row[0]) if row else None

    def _schedules(self):
        with self.db() as c:
            return [json.loads(r[0]) for r in c.execute(
                "SELECT body FROM nx_records WHERE kind='schedule' ORDER BY updated DESC")]

    def project(self,pid):
        if pid=='local':
            return dict(id='local',name='个人空间',path='',read=False,execute=False,write=False,models=providers.model_ids())
        project=self._record_by_id(pid)
        require(project and project['kind']=='project','找不到项目')
        return project

    def record(self,obj):
        obj=dict(obj)
        kind=obj['kind']
        require(kind in ('project','doc','memory','flow','decision','growth','schedule','rating','role'),'记录类型不支持')
        require(obj.get('title','').strip(),'标题不能为空')
        key=obj.get('id') or uid()
        old=self._record_by_id(key) if obj.get('id') else None
        require(not obj.get('id') or old and old['kind']==kind,'不允许更改记录类型')
        obj.update(id=key,updated=now(),project_id=obj.get('project_id','local'))
        if kind=='project':
            path=obj['path'].strip()
            require(re.match(r'^[a-zA-Z]:[\\/]',path) and ':' not in path[2:] and not path.startswith('\\\\'),'请输入本地绝对目录')
            protected=[Path(x).resolve() for x in os.environ.get("NEXUS_PROTECTED_DIRS","").split(os.pathsep) if x.strip()]
            def permitted(directory):
                return all(not directory.is_relative_to(d) and not d.is_relative_to(directory) for d in protected)
            require(permitted(Path(os.path.abspath(path))),'该目录不在本次授权范围内')
            p=Path(path).resolve()
            require(permitted(p),'该目录不在本次授权范围内')
            require(p.is_dir() and p.parent!=p and not p.is_relative_to(Path(os.environ.get('SystemRoot','C:/Windows'))),'项目路径无效')
            require((not p.is_relative_to(ROOT) and not ROOT.is_relative_to(p)) or (p.is_relative_to(self.data) and p!=self.data),'禁止在工作台目录执行')
            require(obj.get('confirmed') is True,'请确认项目授权')
            obj['path']=str(p)
            if old:
                require(old['path']==str(p),'改变路径请新建项目')
        else:
            self.project(obj['project_id'])
        if kind in ('doc','memory'):
            require(obj.get('text','').strip() and len(obj['text'])<=500000,'请提供有效正文')
            if obj.get('expires'):
                dt.date.fromisoformat(obj['expires'])
        if kind=='schedule':
            require(obj['job_kind'] in ('debate','search'),'只能调度讨论或检索')
            require(obj['period'] in ('weekly','monthly','once'),'周期无效')
            when=dt.datetime.fromisoformat(obj['next'])
            require(when.tzinfo is None,'请使用本机日期时间')
            obj['next']=when.isoformat(timespec='seconds')
            if obj.get('enabled'):
                require(obj.get('confirmed') is True,'启用定时运行需要授权')
        with self.lock, self.db() as c:
            if kind=='project':
                require(all(j.project['id']!=key for j in self.running.values()),'请先停止该项目任务')
            c.execute('INSERT OR REPLACE INTO nx_records VALUES(?,?,?,?)',(key,kind,obj['updated'],pack(obj)))
        self.audit('保存 '+kind,key)
        return obj

    def delete_model(self, data):
        require(isinstance(data,dict) and set(data)=={'id','revision','confirmed'}
                and data['confirmed'] is True and isinstance(data['id'],str) and data['id'],
                '请确认删除模型。')
        mid=data['id']
        with self.lock, self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            # Never change a queued job, pause an active task or silently switch a schedule.
            ref=pack(mid)
            linked=db.execute("""SELECT 1 FROM nx_jobs j WHERE
                status IN ('queued','running','waiting','paused') AND
                (instr(spec,?) OR instr(state,?) OR EXISTS (
                    SELECT 1 FROM nx_commands WHERE job=j.id AND instr(body,?))) LIMIT 1""",
                (ref,ref,ref)).fetchone()
            require(not linked and not any(ref in pack(ctx.spec) for ctx in self.running.values()),
                    '此模型有未结束的任务，请完成或取消任务后再删除。')
            records=db.execute("SELECT id,kind,body FROM nx_records WHERE kind IN ('project','doc','memory','schedule') AND instr(body,?)",(ref,)).fetchall()
            for key,kind,body in records:
                row=json.loads(body)
                if kind=='schedule':
                    require(not row.get('enabled') or ref not in pack(row.get('spec',{})),
                            '此模型用于已启用的定时任务，请先停用该计划或更换模型。')
                elif mid in row.get('models',[]):
                    row['models']=[x for x in row['models'] if x!=mid]
                    row['updated']=now()
                    db.execute("UPDATE nx_records SET updated=?,body=? WHERE id=?",(row['updated'],pack(row),key))
            providers.delete_profile(db,mid,data['revision'])
            db.execute('INSERT INTO nx_audit(stamp,action,ref) VALUES(?,?,?)',(now(),'删除模型',mid))
        return True

    def remove(self,key):
        with self.lock,self.db() as c:
            require(key not in self.running,'请先停止该任务')
            require(not c.execute("SELECT id FROM nx_jobs WHERE project=?",(key,)).fetchone(),'请先删除项目下的任务')
            require(not any(r['project_id']==key for r in self.records()),'请先删除该项目的资料')
            c.execute("DELETE FROM nx_drafts WHERE project=? AND project<>'local'",(key,))
            c.execute('DELETE FROM nx_records WHERE id=?',(key,))
            library.remove_jobs(c, [(key,)])
        self.audit('删除记录',key)

    def create(self,kind,spec,state=None):
        # A profile cannot disappear between participant validation and queueing.
        with self.lock:
            return self._create_locked(kind,spec,state)

    def _create_locked(self,kind,spec,state):
        require(kind in ('chat','agent','debate','meeting','workflow','engineering','rollback','search','probe'),'未知任务')
        spec=dict(spec)
        require(0<len(spec.get('question','').strip())<=24000,'请输入不超过 24000 字的问题')
        spec.setdefault('project_id','local')
        project=self.project(spec['project_id'])
        output_options=languages.settings(spec)
        if kind=='meeting':
            spec=meeting.prepare(spec,project)
        elif kind=='agent':
            spec=agent.prepare(spec,project)
        if kind=='chat':
            spec={k:v for k,v in spec.items() if k in (
                'model','question','project_id','budget','paid','timeout','background',
                'thinking','system','tokens','priority')}
            mid=spec.get('model')
            require(mid in project['models'] and providers.profile(mid)['enabled'],'模型未启用或当前项目未授权')
            require(mid in ('mock','codex') or spec.get('paid') is True,'需要确认本次对话的接口与预算')
            require(len(spec.get('system',''))<=2000,'对话要求最多 2000 字')
            spec['chat_identity']=agent.identity(mid)
        if kind in ('chat','meeting','workflow','agent','debate','engineering'):
            spec.update(output_options)
        require(0<=float(spec.get('budget',1))<=10000,'任务预算无效')
        require(15<=int(spec.get('timeout',900))<=7200,'任务超时应为 15 至 7200 秒')
        require(len(spec.get('nodes',[]))<=60,'工作流节点过多')
        require(len(spec.get('seats',[]))<=8,'最多 8 个席位')
        if spec.get('depends'):
            self.task(spec['depends'])
        key=uid()
        with self.db() as c:
            c.execute('INSERT INTO nx_jobs(id,kind,project,question,status,priority,created,updated,spec,state,result) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                (key,kind,spec['project_id'],spec['question'],'queued',int(spec.get('priority',5)),now(),now(),pack(spec),pack(state or {}),'{}'))
        self.audit('新建 '+kind,key)
        return key

    def task(self,key,db=None):
        with (self.db() if db is None else nullcontext(db)) as c:
            r=c.execute('SELECT * FROM nx_jobs WHERE id=?',(key,)).fetchone()
            require(r,'找不到任务')
            t=dict(r)
            for name in ('spec','state','result'):
                t[name]=json.loads(t[name])
            return t

    def status(self,key,status,error='',*,manual=False):
        stamp=now()
        chime=False
        with self.db() as c:
            source=None
            if not manual and status in ('failed','paused'):
                c.execute('BEGIN IMMEDIATE')
                source=c.execute("SELECT kind FROM nx_jobs WHERE id=? AND status IN ('running','queued')",(key,)).fetchone()
            changed=c.execute('UPDATE nx_jobs SET status=?,error=?,updated=? WHERE id=? AND status NOT IN ("cancelled","completed")',
                              (status,clean(error),stamp,key)).rowcount
            if changed and source:
                chime=_notify(c,key,source['kind'],stamp,status)
        if chime:
            self._ring()
        self.audit(status,key)

    def control(self,key,action,command=None):
        with self.lock:
            t=self.task(key)
            if action in ('pause','cancel'):
                if key in self.running:
                    self.running[key].stopped.set()
                self.status(key,'paused' if action=='pause' else 'cancelled','手动操作',manual=True)
            elif action=='branch':
                require(t['kind']=='debate','仅讨论可创建分支')
                spec,state=debate.branch(t['spec'],t['state'],int(command['id']))
                spec['parent']=key
                return self.create('debate',spec,state)
            elif action in ('resume','retry','command'):
                require(t['status']!='cancelled','任务已经取消')
                require(t['status'] not in ('running','queued') or action=='command','任务正在进行')
                require(t['status']!='completed' or t['kind'] in ('chat','debate') and action=='command','任务已完成')
                if t['kind']=='meeting' and t['state'].get('confirm'):
                    require(action=='command','请先确认全部分工')
                if action=='command':
                    require(isinstance(command,dict),'指令无效')
                    if t['kind']=='chat':
                        require(t['status']=='completed' and command.get('action')=='say','请等待回答完成，失败时请先重试')
                        text=command.get('text')
                        require(isinstance(text,str) and 0<len(text.strip())<=24000,'每条消息限 1 至 24000 字')
                        require(t['spec']['model'] in self.project(t['project'])['models'],'该项目已撤销模型权限')
                        require(t['spec']['chat_identity']==agent.identity(t['spec']['model']),'模型或接口已变更，请新开对话')
                        command={'action':'say','text':text.strip()}
                    elif t['kind']=='meeting':
                        command=meeting.validate_command(t,command)
                    else:
                        require(t['kind']=='debate' or (t['status']=='paused' and t['state'].get('confirm') and command['action'] in ('approve','skip')),'当前不能提交此指令')
                    if command.get('action')=='add':
                        model=command['seat']['model']
                        require(model in self.project(t['project'])['models'],'项目未授权新席位')
                        if model not in ('codex','mock') and not t['spec'].get('paid'):
                            require(command.get('paid') is True,'未授权付费席位')
                            t['spec']['paid']=True
                if t['status']=='failed':
                    require(t['attempts']<3,'已达重试上限')
                with self.db() as c:
                    if action=='command':
                        if command.get('action')=='add' and t['spec'].get('paid'):
                            c.execute('UPDATE nx_jobs SET spec=? WHERE id=?',(pack(t['spec']),key))
                            if key in self.running:
                                self.running[key].spec['paid']=True
                        c.execute('INSERT INTO nx_commands(job,body) VALUES(?,?)',(key,pack(command)))
                    if t['status'] not in ('running','queued'):
                        if t['kind']=='chat' and action=='command':
                            c.execute("UPDATE nx_jobs SET progress=0,result='{}',attempts=0 WHERE id=?",(key,))
                        c.execute("UPDATE nx_jobs SET status='queued',error='',attempts=attempts+?,updated=? WHERE id=?",(int(t['status']=='failed'),now(),key))
                self.audit(action,key)
            else:
                raise ValueError("未知操作")
            return key

    def all_stop(self,emergency=True):
        with self.lock,self.db() as c:
            for ctx in self.running.values():
                ctx.stopped.set()
            status='cancelled' if emergency else 'paused'
            where="('running','queued','paused')" if emergency else "('running','queued')"
            c.execute('UPDATE nx_jobs SET status=?,error=? WHERE status IN '+where,(status,'全部停止' if emergency else '服务关闭'))
            if emergency:
                for r in self._schedules():
                    r['enabled']=False
                    c.execute('UPDATE nx_records SET body=? WHERE id=?',(pack(r),r['id']))
        self.audit('紧急停止' if emergency else '服务关闭')

    def execute(self,ctx):
        try:
            ctx.check()
            def probe(x):
                return {'summary':x.call(x.spec['model'],x.spec['question'])}
            def lookup(x):
                return {'items':x.search(x.spec['question'])}
            if ctx.kind=='chat':
                require(ctx.spec['chat_identity']==agent.identity(ctx.spec['model']),'接口或模型已更换，请新开对话')
            result={'chat':chat.run,'agent':agent.run,'debate':debate.run,'meeting':meeting.run,'engineering':engineering.run,'workflow':engineering.workflow,
                    'rollback':engineering.rollback,'search':lookup,'probe':probe}[ctx.kind](ctx)
            ctx.check()
            ctx.save(100)
            with self.lock,self.db() as c:
                queued=ctx.kind in ('debate','chat') and c.execute('SELECT 1 FROM nx_commands WHERE job=? AND id>?',(ctx.id,ctx.cursor)).fetchone()
                if ctx.kind=='chat':
                    queued=queued or chat.has_pending(ctx.state)
                stamp=now()
                changed=c.execute("UPDATE nx_jobs SET status=?,result=?,updated=? WHERE id=? AND status='running'",
                         ('queued' if queued else 'completed',pack({} if ctx.kind=='debate' else result),stamp,ctx.id)).rowcount
                missing_file=ctx.kind=='meeting' and result.get('delivery',{}).get('ready') is False
                event=None
                if missing_file:
                    event='delivery-partial' if any(i['ready'] for i in result['delivery'].get('items',[])) else 'delivery-error'
                chime=changed and not queued and _notify(c,ctx.id,ctx.kind,stamp,event)
            if chime:
                self._ring()
            self.audit('任务结束',ctx.id)
        except Halt:
            pass
        except Exception as exc:
            if not ctx.stopped.is_set():
                self.status(ctx.id,'failed',clean(exc) or type(exc).__name__)
        finally:
            with self.lock:
                self.running.pop(ctx.id,None)

    def schedule(self):
        for r in self._schedules():
            if not r.get('enabled') or r['next']>now():
                continue
            when=dt.datetime.fromisoformat(r['next'])
            if r['period']=='once':
                r['enabled']=False
            else:
                while when<=dt.datetime.now():
                    if r['period']=='weekly':
                        when+=dt.timedelta(days=7)
                    else:
                        y,m=when.year+when.month//12,when.month%12+1
                        when=when.replace(year=y,month=m,day=min(when.day,calendar.monthrange(y,m)[1]))
                r['next']=when.isoformat(timespec='minutes')
            self.record(r)
            try:
                self.create(r['job_kind'],dict(r['spec'],background=True,project_id=r['project_id']))
            except (KeyError,ValueError,TypeError):
                r['enabled']=False
                self.record(r)
                self.audit('定时任务参数无效，已停用',r['id'])

    def tick(self):
        with self.lock:
            if time.monotonic()-self.last_schedule>15:
                self.last_schedule=time.monotonic()
                self.schedule()
            away=time.monotonic()-self.last_ping>50
            for ctx in list(self.running.values()):
                if away and not ctx.spec.get('background'):
                    self.control(ctx.id,'pause')
            with self.db() as c:
                ids=c.execute("SELECT id FROM nx_jobs WHERE status='queued' ORDER BY priority DESC,created").fetchall()
            for row in ids:
                key=row[0]
                if len(self.running)>=4:
                    break
                if key in self.running:
                    continue
                try:
                    job=self.task(key)
                    if away and not job['spec'].get('background'):
                        self.control(key,'pause')
                        continue
                    dep=job['spec'].get('depends')
                    if dep:
                        prev=self.task(dep)
                        if prev['status'] in ('failed','cancelled'):
                            self.status(key,'paused','依赖任务未成功')
                        if prev['status']!='completed':
                            continue
                    ctx=Context(self,job)
                    self.status(key,'running')
                    self.running[key]=ctx
                    threading.Thread(target=self.execute,args=(ctx,),daemon=True).start()
                except Exception as e:
                    self.status(key,'failed',clean(e))
    def loop(self):
        while not self.stop.wait(.4):
            try:
                self.tick()
                with self.lock:
                    self.privacy.auto()
            except Exception as e:
                self.audit('调度异常',type(e).__name__)

    def snapshot(self,full=False):
        self.last_ping=time.monotonic()
        with self.db() as c:
            c.execute('BEGIN')
            jobs=[dict(r) for r in c.execute("SELECT id,kind,project,question,progress,status,created,updated,error,json_extract(spec,'$.model') as model,json_extract(spec,'$.mode') as mode FROM nx_jobs ORDER BY updated DESC, rowid DESC")]
            audit=[dict(r) for r in c.execute('SELECT * FROM nx_audit ORDER BY id DESC LIMIT 250')]
            items=[dict(r,read=bool(r['read'])) for r in c.execute(
                'SELECT id,job,kind,stamp,read FROM nx_notifications ORDER BY id DESC LIMIT ?',(NOTIFICATION_LIMIT,))]
            notifications=dict(prefs=_notification_prefs(c),items=items)
            active={r[0] for r in c.execute("SELECT DISTINCT model_id FROM ai_calls WHERE status='reserved'")}
            signals={r[0]:dict(revision=r[1],verified=bool(r[2]),connection_failed=bool(r[3]),active=r[0] in active)
                     for r in c.execute("SELECT id,revision,verified,connection_failed FROM ai_models WHERE enabled=1")}
        obj=dict(jobs=jobs,audit=audit,stats=providers.stats(),notifications=notifications,model_signals=signals)
        if full:
            obj.update(records=self.records(),models=providers.models(),local=self.project('local'))
        return obj

    def backup(self):
        from .privacy import folder, save_copy
        with self.lock:
            name=save_copy(self,folder(self.data,self.privacy.cfg))
            self.audit('数据库备份',name)
            return name

