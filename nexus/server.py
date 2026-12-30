"""Loopback-only web entry. No GET mutation, no CORS, no arbitrary path handler."""
import json, mimetypes, secrets, threading, time, sys, os, hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from . import floor, chimes
from .runtime import Service, ROOT, pack, clean, require, providers, engineering, knowledge

VERSION=(ROOT/'VERSION').read_text('ascii').strip()
PORT=18763
WEB=ROOT/'web'

def play_chime():
    """Use Windows' notification sound once, without changing the system volume."""
    try:
        import winsound
        flags = winsound.SND_ALIAS | winsound.SND_ASYNC | getattr(winsound, 'SND_SYSTEM', 0)
        winsound.PlaySound('SystemNotification', flags)
    except (ImportError, RuntimeError, OSError) as exc:
        raise ValueError('系统提示音不可用，请检查 Windows 声音设置。') from exc

_EXPORT_MIME = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pdf": "application/pdf",
    "md": "text/markdown; charset=utf-8",
    "txt": "text/plain; charset=utf-8",
}


def export_task(service, body):
    """Only accept a stored task identifier, never markup, output paths or model data."""
    from .document_export import render_document
    from .transcript import transcript

    require(isinstance(body, dict) and set(body) <= {"id","project","format","single"}
            and isinstance(body.get("id"), str) and isinstance(body.get("project"), str)
            and isinstance(body.get("format"), str) and body["format"] in _EXPORT_MIME,
            "不支持的导出格式。")
    fmt, single = body["format"], body.get("single")
    with service.db() as db:
        db.execute("BEGIN")
        task = service.task(body["id"], db=db)
        require(task["project"] == body["project"], "请切换到任务所在的项目。")
        if single is None:
            require(task["status"] == "completed", "请等任务完成后再导出全文。")
        else:
            require(task["kind"] == "chat" and type(single) is int and single >= 0,
                    "请选择一条已完成的 AI 回答")
        names = dict(db.execute("SELECT id, coalesce(nullif(name,''),model) FROM ai_models UNION ALL SELECT id,name FROM nx_removed_models"))
    title, sections = transcript(task, names, single=single)
    return render_document(fmt, title, sections), _EXPORT_MIME[fmt]


def dispatch(s,op,b):
    if op.startswith('privacy-'):
        return s.privacy.request(op,b)
    if getattr(s,'privacy',None) and s.privacy.cfg['local'] and op in ('catalog','exchange','account-models','open-link'):
        raise ValueError('纯本地模式已阻止联网操作')
    if op=='drafts':
        from . import drafts
        return drafts.request(s,b)
    if op.startswith('library-'):
        from . import library
        return library.dispatch(s,op,b)
    if op=='open-link':
        from . import chrome
        require(isinstance(b,dict) and set(b)=={'url'}, '无效的网页链接。')
        return chrome.open_tab(b['url'])
    if op=='catalog':
        from . import catalog
        require(isinstance(b,dict) and set(b) <= {'provider','refresh','supplement'}, '仅需选择供应商')
        return catalog.lookup(b.get('provider'), b.get('refresh',False), b.get('supplement',False))
    if op=='account-models':
        from . import account_models
        require(isinstance(b,dict) and b.get('confirmed') is True and
                set(b) <= {'provider','key','id','base_url','confirmed'}, '请先确认查询账号型号')
        return account_models.list_ids(b)
    if op=='exchange':
        from . import exchange
        require(isinstance(b,dict) and set(b) <= {'currency', 'refresh'} and
                isinstance(b.get('refresh', False), bool), '汇率请求参数错误')
        return exchange.lookup(b.get('currency'), refresh=b.get('refresh',False))
    if op=='notifications-test':
        require(callable(s.on_chime), '当前服务没有可用的提示音。')
        require(isinstance(b,dict) and set(b)<={'pcm'},'提醒设置无效')
        if 'pcm' in b:
            s.on_chime(chimes.decode(b['pcm']))
        else:
            s.on_chime()
        return {'ok': True}
    if op=='snapshot':
        obj=s.snapshot(b.get('full',False))
        obj['version']=VERSION
        if b.get('full'):
            from . import localqwen
            obj['local_qwen']=localqwen.status(s.data)
            obj['presets']=providers.presets()
            obj['suggested_rates']=providers.suggested_rates()
            obj['currencies']=providers.CURRENCIES
            from . import tool_policy
            obj['tool_defaults']=tool_policy.DEFAULTS
            from . import catalog
            obj['catalog_ids']=catalog.seed()
            from .example_bank import examples
            obj['examples']=examples()
            with s.db() as db:
                if b.get('with_drafts') is True:
                    from . import drafts
                    db.execute('BEGIN')
                    obj['draft_store']=drafts.read(db)
                obj['removed_models']=[dict(r) for r in db.execute('SELECT * FROM nx_removed_models')]
            for m in obj['models']:
                if m['type']=='custom' and m['base_url']==localqwen.BASE and m['model']==localqwen.MODEL:
                    m['managed']=True
                    if m['name']=='兼容接口':
                        m['name']='本地 Qwen3'
                    m['provider']='Qwen · llama.cpp'
                    m['status']=obj['local_qwen']
                    m['ready']=m['enabled'] and localqwen.running(s.data)
        return obj
    if op=='local-model':
        from . import localqwen
        with s.lock:
            require(not s.running,'请等待活动任务结束')
            if b.get('action')=='start':
                require(b.get('confirmed') is True,'请确认启动本地千问')
                cfg=localqwen.start(s.data)
                # Never replace an existing compatible endpoint with the bundled runtime.
                existing=next((m for m in providers.models() if m['type']=='custom'
                    and m['model']==localqwen.MODEL and m['base_url']==localqwen.BASE),None)
                try:
                    if existing:
                        if not existing['enabled']:
                            providers.configure(dict(id=existing['id'],enabled=True))
                    else:
                        providers.configure(dict(cfg,id='new',type='custom',name='本地 Qwen3'))
                except Exception:
                    localqwen.stop(s.data)
                    raise
            elif b.get('action')=='stop':
                localqwen.stop(s.data)
            else:
                raise ValueError('无效操作')
            s.audit('本地千问',b.get('action'))
            return localqwen.status(s.data)
    if op=='floor':
        return floor.command(s,b)
    if op=='task':
        with s.db() as c:
            c.execute('BEGIN')
            task=s.task(b['id'],db=c)
            from . import library
            task['library']=library.details(c,b['id'])
            if task['kind']=='meeting':
                task['floor']=floor.read(c,b['id'])
                ctx=s.running.get(b['id'])
                if b.get('viewing') is True and ctx:
                    ctx.viewed_at=time.monotonic()
            # The live viewer renders finished jobs from their saved state. Other
            # callers may still explicitly replay the original event stream.
            rows=()
            if b.get('live_only') is not True or task['status'] not in ('completed','cancelled'):
                rows=c.execute('SELECT * FROM nx_events WHERE job=? AND id>? ORDER BY id LIMIT 500',
                               (b['id'],int(b.get('since',0)))).fetchall()
            task['events']=[dict(dict(r),body=json.loads(r['body'])) for r in rows]
            task['usage']=[dict(r) for r in c.execute('SELECT model_id,input_tokens,output_tokens,cached_tokens,status,cost/1000000.0 AS amount,reserved/1000000.0 AS hold FROM ai_calls WHERE task_id=?',(b['id'],))]
        return task
    if op=='create':
        return s.create(b['kind'],b['spec'])
    if op=='control':
        return s.control(b['id'],b['action'],b.get('command'))
    if op=='stop':
        s.all_stop()
        return True
    if op=='save':
        return s.record(b)
    if op=='delete':
        s.remove(b['id'])
        return True
    if op=='demo':
        path=engineering.create_demo(s.data)
        return s.record(dict(kind='project',title='缺陷修复练习',name='缺陷修复练习',path=str(path),read=True,execute=True,write=False,models=['mock'],confirmed=True))
    if op=='extract':
        return knowledge.extract(b['name'],b['data'])
    if op=='calculate':
        return knowledge.calculate(b['text'])
    if op=='delete-model':
        return s.delete_model(b)
    if op=='model':
        with s.lock:
            require(not s.running,'请等活动请求结束后再调整模型')
            if b['id']!='new':
                current=providers.profile(b['id'])
                changed=any(k in b and str(b[k]).strip().rstrip('/')!=current[k] for k in ('base_url','model'))
                if changed and current['model']:
                    with s.db() as c:
                        used=c.execute("SELECT 1 FROM nx_jobs WHERE instr(spec,?)>0 OR instr(state,?)>0 LIMIT 1",
                                       (pack(b['id']),pack(b['id']))).fetchone()
                    shared=any(b['id'] in r.get('models',[]) or (r['kind'] in ('schedule','flow') and
                               pack(b['id']) in pack(r)) for r in s.records())
                    require(not (used or shared),'已有历史或授权关联此配置。更换模型或地址请用「添加模型」，原对话不会转发。')
            saved=providers.configure(b)
            s.audit('模型配置更新',saved['id'])
        return {'id':saved['id']}
    if op=='notifications':
        return s.set_notifications(b)
    if op=='notifications-read':
        return s.read_notifications(b)
    if op=='settings':
        providers.settings(b)
        s.audit('预算已更新')
        return True
    if op=='reconcile':
        providers.reconcile(b['id'],b['cost'])
        s.audit('人工核销',str(b['id']))
        return True
    if op=='backup':
        return s.backup()
    if op=='export':
        return dict(records=s.records(),jobs=[s.task(j['id']) for j in s.snapshot()['jobs']])
    raise ValueError('不支持的操作')


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def respond(self,content,mime='application/json; charset=utf-8',code=200):
        try:
            if not isinstance(content,bytes):
                content=pack(content).encode()
            self.send_response(code)
            self.send_header('Content-Type',mime)
            self.send_header('Content-Length',str(len(content)))
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Security-Policy',
                "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:")
            self.send_header('Referrer-Policy','no-referrer')
            self.end_headers()
            self.wfile.write(content)
        except (ConnectionAbortedError,ConnectionResetError,BrokenPipeError):
            pass

    def allowed(self):
        return self.headers.get('Host')==self.server.host and self.headers.get('Origin','http://'+self.server.host)=='http://'+self.server.host

    def do_GET(self):
        if not self.allowed():
            return self.respond({},code=403)
        if self.path=='/health':
            instance=hashlib.sha256(str(self.server.app.data.resolve()).casefold().encode()).hexdigest()
            return self.respond({'service':'AI Nexus','version':VERSION.removeprefix('V'),'pid':os.getpid(),'instance':instance})
        path=self.path.split('?')[0].lstrip('/') or 'index.html'
        p=(WEB/path).resolve()
        if not p.is_relative_to(WEB) or not p.is_file() or ':' in path:
            return self.respond({},code=404)
        mime={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.html':'text/html; charset=utf-8'}.get(p.suffix,mimetypes.guess_type(p)[0] or 'application/octet-stream')
        content=p.read_bytes()
        if p.name=='index.html':
            content=content.replace(b'__NONCE__',self.server.token.encode())
            access=getattr(self.server.app,'privacy',None)
            content=content.replace(b'__LOCK__',b'yes' if access and access.cfg['password'] else b'no')
        self.respond(content,mime)

    def do_POST(self):
        if (not self.allowed() or self.headers.get('X-Nexus')!=self.server.token
                or not self.path.startswith('/api/')
                or (self.path=='/api/open-link' and self.headers.get('Origin')!='http://'+self.server.host)):
            self.close_connection = True
            self.respond({},code=403)
            # Windows can reset a socket closed with a pending POST body, losing
            # the 403. Discard a small bounded body without parsing or dispatch.
            try:
                length = int(self.headers.get('Content-Length', 0))
                if 0 < length <= 65536:
                    self.connection.settimeout(.25)
                    self.rfile.read(length)
            except (OSError, ValueError):
                pass
            return
        try:
            length=int(self.headers.get('Content-Length',0))
            op=self.path[5:]
            access=getattr(self.server.app,'privacy',None)
            token=self.headers.get('X-Session','')
            if access and op not in ('privacy-status','privacy-unlock','shutdown') and not access.valid(token,op=='privacy-touch'):
                self.close_connection=True
                return self.respond({'error':'工作台已锁定'},code=401)
            require(0<length<=(730_000_000 if op=='privacy-import' else 12_000_000),'请求过大或长度无效')
            b=json.loads(self.rfile.read(length))
            if access:
                if op=='privacy-status':
                    return self.respond({'value':access.status(token)})
                if op=='privacy-unlock':
                    return self.respond({'value':access.unlock(b.get('password'))})
                if op=='privacy-lock':
                    with access.guard:
                        access.sessions.clear()
                    return self.respond({'value':True})
                if op=='privacy-touch':
                    return self.respond({'value':True})
                if op!='shutdown':
                    with access.access(op in ('privacy-encrypt','privacy-import','privacy-save')):
                        if not access.valid(token):
                            return self.respond({'error':'工作台已锁定'},code=401)
                        return self.operation(op,b)
            return self.operation(op,b)
        except Exception as exc:
            err=clean(exc) if isinstance(exc,(ValueError,providers.ProviderError)) else '操作失败，请检查输入和服务状态。'+type(exc).__name__
            self.respond({'error':err},code=400)

    def operation(self,op,b):
            if op=='delivery':
                from . import deliver
                return self.respond(*deliver.fetch(self.server.app,b))
            if op=='export':
                document, mime=export_task(self.server.app,b)
                return self.respond(document,mime)
            if op=='shutdown':
                self.respond({'ok':True})
                self.server.shutdown()
                return
            result=dispatch(self.server.app,op,b)
            access=getattr(self.server.app,'privacy',None)
            review=bool(access and op in ('snapshot','task') and access.pending)
            self.respond({'value':result,**({'review':True} if review else {})})


def serve(data,port=PORT):
    http=ThreadingHTTPServer(('127.0.0.1',port),Handler)
    http.host='127.0.0.1:'+str(port)
    http.token=secrets.token_urlsafe(32)
    app=http.app=Service(data)
    def network_guard(event,args):
        if event in ('socket.connect','socket.getaddrinfo','socket.sendto') and app.privacy.cfg['local'] and not app.stop.is_set():
            addr=args[0] if event=='socket.getaddrinfo' else args[1][0]
            if addr not in ('127.0.0.1','::1','localhost',None):
                raise PermissionError('纯本地模式已阻止网络请求')
    sys.addaudithook(network_guard)
    def ring(*preview):
        chimes.play(preview[0] if preview else chimes.stored(app),play_chime)
    app.on_chime=ring
    worker=threading.Thread(target=app.loop,daemon=True)
    worker.start()
    try:
        http.serve_forever()
    finally:
        app.stop.set()
        worker.join(3)
        app.all_stop(False)
        for _ in range(60):
            if not app.running:
                break
            time.sleep(.2)
        http.server_close()
        from . import localqwen
        localqwen.stop(app.data)
        with app.lock:
            if app.privacy.cfg['period']=='exit' and (not app.privacy.away or app.privacy.cfg['failure'] or time.time()-app.privacy.cfg['last']>60):
                app.privacy.auto(exit=True)


if __name__=='__main__':
    serve(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT/'data',int(sys.argv[2]) if len(sys.argv)>2 else PORT)

