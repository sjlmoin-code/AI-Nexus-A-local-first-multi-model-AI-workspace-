"""AI Nexus Windows launcher. Only the standard library is needed before setup."""
from __future__ import annotations

from contextlib import contextmanager, closing
from datetime import datetime
from pathlib import Path
import ctypes
import hashlib
import http.client
import json
import os
import re
import shutil
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import uuid


ROOT = Path(__file__).resolve().parents[1]
# The desktop shortcut uses pythonw -I, which excludes the project from sys.path.
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
from nexus.chrome import browser
from nexus import vault, privacy

DATA = ROOT / "data"
PY = ROOT / ".venv" / "Scripts" / "python.exe"
PYW = PY.with_name("pythonw.exe")
PORT = 18763
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
SYSTEM = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"


def require(test, message):
    if not test:
        raise ValueError(message)


def say(message):
    if sys.stdout is not None:
        print(message, flush=True)


def remove_redirects(path):
    require(path.resolve() == path and not path.is_symlink() and not path.is_junction(),
            f"拒绝访问重定向路径 {path}")


def protect(data):
    """Protect new data, database sidecars and backups under the Windows user SID."""
    remove_redirects(data)
    data.mkdir(exist_ok=True)
    require(data.is_dir(), "找不到数据目录")
    if os.name != "nt":
        data.chmod(0o700)
        return
    ident = subprocess.check_output([SYSTEM/"whoami.exe", "/user", "/fo", "csv", "/nh"],
                                    creationflags=HIDDEN)
    match = re.search(rb"S-1-\d+(?:-\d+){2,}", ident)
    require(match, "无法读取 Windows 用户 SID")
    sid = match.group(0).decode("ascii")
    # /inheritance:r removes inherited access. No recursive operation on unrelated files.
    proc = subprocess.run([SYSTEM/"icacls.exe", data, "/inheritance:r", "/grant:r",
                           f"*{sid}:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"],
                          capture_output=True, creationflags=HIDDEN)
    require(proc.returncode == 0, "无法设置当前用户数据目录权限，请使用本地 NTFS 磁盘并检查权限")


def setup():
    require(os.name == "nt" and sys.version_info[:2] == (3,14) and struct.calcsize("P") == 8,
            "需要 Windows x64 的 Python 3.14，请安装后重试")
    protect(DATA)
    remove_redirects(ROOT / ".venv")
    if not PY.exists():
        say("正在创建项目虚拟环境…")
        subprocess.run([sys.executable, "-I", "-m", "venv", ROOT/".venv"], cwd=ROOT, check=True)
    say("正在从 PyPI 安装固定版本依赖…")
    env = {**os.environ, "PIP_DISABLE_PIP_VERSION_CHECK":"1", "PIP_NO_INPUT":"1"}
    subprocess.run([PY, "-I", "-m", "pip", "--isolated", "install", "--index-url","https://pypi.org/simple",
                    "--no-cache-dir", "-r", ROOT/"requirements.txt"],
                   env=env, cwd=ROOT, check=True)
    subprocess.run([PY,"-I","-m","pip","check"], cwd=ROOT, check=True, env=env)
    subprocess.run([PY,"-I","-X","utf8",ROOT/"tools"/"build_examples.py"],cwd=ROOT,check=True)
    say("安装完成。双击 start.cmd 打开 Chrome 独立窗口，或双击 web.cmd 使用常用的 Chrome 浏览器。")


def desktop_shortcut():
    ps = SYSTEM / "WindowsPowerShell" / "v1.0" / "powershell.exe"
    code = """
$ErrorActionPreference='Stop'
$path=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'AI Nexus.lnk'
if(Test-Path -LiteralPath $path){throw 'AI Nexus.lnk already exists'}
$shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($path)
$shortcut.TargetPath=$env:NEXUS_PYW
$shortcut.WorkingDirectory=$env:NEXUS_BASE
$shortcut.Arguments='-I -X utf8 "'+(Join-Path $env:NEXUS_BASE 'tools\\launch.py')+'" start'
$shortcut.Description='AI Nexus'
$icon=Join-Path $env:NEXUS_BASE 'web\\nexus.ico'
if(Test-Path -LiteralPath $icon){$shortcut.IconLocation=$icon}
$shortcut.Save()
"""
    subprocess.run([ps, "-NoProfile", "-NonInteractive", "-Command", code], check=True,
                   env={**os.environ,"NEXUS_BASE":str(ROOT),"NEXUS_PYW":str(PYW)})
    say("已创建桌面快捷方式 AI Nexus。")


@contextmanager
def maintenance(data):
    """Short-lived process lock. The OS also releases this after a crash."""
    path = data / "launcher.lock"
    remove_redirects(path)
    with path.open("a+b") as handle:
        if not handle.tell():
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def sqlite_file(path, *, readonly=True):
    remove_redirects(path)
    db = vault.connect(path,readonly=readonly)
    db.execute("PRAGMA trusted_schema=OFF")
    return db


def check_copy(db):
    require(db.execute("PRAGMA quick_check").fetchall()==[("ok",)], "数据库完整性检查未通过")
    require(not db.execute("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").fetchone(),
            "备份含未知触发器或视图")
    require(db.execute("SELECT MAX(version) FROM nx_meta").fetchone()==(1,), "不支持的数据库版本")
    for table in ("nx_jobs","nx_commands","nx_records","nx_audit","ai_calls","ai_models","ai_budget"):
        db.execute("SELECT * FROM "+table+" LIMIT 0")


class Launcher:
    def __init__(self, data=DATA, port=PORT):
        self.data = Path(data)
        self.db = self.data / "nexus.sqlite3"
        self.log = self.data / "service.log"
        self.path = self.db
        self.port = port
        self.url = f"http://127.0.0.1:{port}/"
        self.identifier = hashlib.sha256(str(self.data.resolve()).casefold().encode()).hexdigest()
        self.process = None

    @property
    def copies(self):
        return privacy.folder(self.data,privacy.settings(self.data))

    def request(self, path, *, token="", timeout=4):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        try:
            if token:
                conn.request("POST", path, body=b"{}", headers={"X-Nexus":token, "Content-Type":"application/json"})
            else:
                conn.request("GET", path)
            result = conn.getresponse()
            require(result.status == 200, f"服务响应异常 HTTP {result.status}，请检查端口与日志")
            return result.read(1_000_000).decode("utf8")
        finally:
            conn.close()

    def health(self):
        # A refused IPv4 connection on Windows can take over two seconds even on
        # loopback. Read the listen table first, without binding a competing socket.
        if os.name == "nt":
            length = ctypes.c_ulong()
            table = ctypes.windll.iphlpapi.GetTcpTable
            if table(None, ctypes.byref(length), False) == 122:
                buf = ctypes.create_string_buffer(length.value)
                if table(buf, ctypes.byref(length), False) == 0:
                    count = struct.unpack_from("<I", buf)[0]
                    rows = (struct.unpack_from("<IIIII", buf, 4+20*i) for i in range(count))
                    if not any(state==2 and socket.ntohs(port & 65535)==self.port
                               for state,_,port,_,_ in rows):
                        return None
        try:
            result = json.loads(self.request("/health",timeout=5))
        except ConnectionRefusedError:
            return None
        require(isinstance(result, dict) and result.get("service")=="AI Nexus" and
                result.get("instance")==self.identifier, "本机端口已被其他程序或另一套工作台占用")
        return result

    def action(self, name):
        require(self.health(), "服务尚未运行")
        token = re.search(r'<meta\s+name="nexus-token"\s+content="([\w-]+)"', self.request("/"))
        require(token, "页面未初始化，无法读取会话标识")
        return json.loads(self.request("/api/"+name, token=token.group(1), timeout=40))

    def service(self):
        protect(self.data)
        with maintenance(self.data):
            running = self.health()
            if running:
                return running
            require(PY.exists(), "请先运行 setup.cmd")
            for path in (self.log, self.db, self.data/'backups'):
                remove_redirects(path)
            with self.log.open("ab") as log:
                log.write(f"\n{datetime.now().isoformat(timespec='seconds')} · 启动服务\n".encode())
                log.flush()
                proc = self.process = subprocess.Popen([PY,"-I","-X","utf8","-u",Path(__file__).resolve(),
                                         "_worker", self.data, str(self.port)],
                                        cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log,
                                        stderr=subprocess.STDOUT, creationflags=HIDDEN)
            for _ in range(120):
                current = self.health()
                if current:
                    require(current["pid"] == proc.pid or proc.poll() is None, "服务进程状态异常")
                    return current
                if proc.poll() is not None:
                    break
                time.sleep(.15)
            raise ValueError(f"后台启动失败，详情见 {self.log}")

    def stop(self):
        if not self.health():
            say("服务已停止。")
            return
        self.action("shutdown")
        for _ in range(160):
            try:
                if not self.health():
                    if self.process is not None:
                        self.process.wait(timeout=20)
                    say("后台服务已停止，未完成的任务将保留检查点。")
                    return
            except (ConnectionError, TimeoutError, http.client.HTTPException):
                pass
            time.sleep(.2)
        raise ValueError("服务仍在停止中，请稍后运行 status.cmd 确认")

    def show(self, desktop=True):
        exe = browser()
        require(exe, "未检测到 Google Chrome。请安装谷歌浏览器后重新打开 AI Nexus。")
        self.service()
        if desktop:
            # Edge may still have the previous profile open. Never share it with Chrome.
            profile = self.data / "browser-chrome"
            remove_redirects(profile)
            args = ["--app="+self.url, "--user-data-dir="+str(profile),
                    "--start-maximized", "--no-first-run", "--no-default-browser-check",
                    "--disable-background-mode", "--disable-sync"]
        else:
            args = [self.url]
        subprocess.Popen([exe, *args], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL)

    def backup_local(self):
        require(self.db.is_file(), "尚未创建数据库，请先启动一次 AI Nexus")
        remove_redirects(self.copies)
        return self.copies / privacy.save_copy(self,self.copies)

    def backup(self):
        protect(self.data)
        with maintenance(self.data):
            if self.health():
                return self.copies / self.action("backup")["value"]
            return self.backup_local()

    def restore(self, filename):
        """Only restore local Nexus backups. Online jobs cannot race a restore."""
        require(re.fullmatch(r"[\w.-]{1,100}\.sqlite3",filename), "仅可选择本地备份文件名")
        source = self.copies / filename
        remove_redirects(source)
        require(source.is_file(), "指定的备份不存在")
        with maintenance(self.data):
            require(not self.health(), "恢复前请运行 stop.cmd 停止后台")
            source_key=vault.key(self.data) if vault.encrypted(source) else ''
            dest_key=vault.key(self.data) if vault.encrypted(self.db) or (not self.db.exists() and source_key) else ''
            with closing(vault.connect(source,readonly=True,password=source_key)) as src:
                check_copy(src)
                previous = self.backup_local() if self.db.exists() else None
                if previous:
                    say("已自动保存恢复前的数据库 "+str(previous))
                with tempfile.TemporaryDirectory(dir=self.data) as folder:
                    stage = Path(folder)/"restore.sqlite3"
                    if source_key or dest_key:
                        vault.copy_as(source,stage,dest_key,source_key)
                    with closing(vault.connect(stage,password=dest_key)) as db:
                        if not (source_key or dest_key):
                            src.backup(db)
                        with db:
                            db.execute("UPDATE nx_jobs SET status='paused',error='备份已恢复，请手动检查后继续' "
                                       "WHERE status IN ('running','queued')")
                            db.execute("DELETE FROM nx_commands WHERE job IN "
                                       "(SELECT id FROM nx_jobs WHERE kind!='debate')")
                            for key, raw in db.execute("SELECT id,body FROM nx_records WHERE kind='schedule'").fetchall():
                                obj=json.loads(raw)
                                obj.update(enabled=False)
                                db.execute("UPDATE nx_records SET body=? WHERE id=?", (json.dumps(obj,ensure_ascii=False),key))
                            if previous:
                                self.merge_ledger(previous, db)
                            db.execute("UPDATE ai_budget SET monthly_limit=0")
                            db.execute("UPDATE ai_models SET verified=0")
                            db.execute("INSERT INTO nx_audit(stamp,action,ref) VALUES(?,?,?)",
                                       (datetime.now().isoformat(timespec="seconds"),"数据库恢复",filename))
                        check_copy(db)
                        # SQLite's online backup API updates the target atomically,
                        # including existing WAL sidecars, without copying stale files.
                        with closing(vault.connect(self.db,password=dest_key)) as dest:
                            db.backup(dest)
                            check_copy(dest)
        say("已恢复。定时任务已禁用，额外付费上限已设为 0 元。请核对供应商账单后重新设置。")
        return previous

    def merge_ledger(self,previous, dest):
        """Retain calls newer than the selected backup, including unsettled usage."""
        with closing(vault.connect(previous,readonly=True,password=vault.key(self.data) if vault.encrypted(previous) else '')) as old:
            fields = ("id","created","model_id","model","task_id","input_tokens","cached_tokens",
                      "output_tokens","cost","reserved","status","elapsed_ms","error","cache_write_tokens")
            if "cache_write_tokens" not in {r[1] for r in dest.execute("PRAGMA table_info(ai_calls)")}:
                dest.execute("ALTER TABLE ai_calls ADD COLUMN cache_write_tokens INTEGER")
            available = {r[1] for r in old.execute("PRAGMA table_info(ai_calls)")}
            names = ",".join(f for f in fields if f in available)
            for row in old.execute("SELECT "+names+" FROM ai_calls ORDER BY id"):
                match = dest.execute("SELECT created,model_id,task_id FROM ai_calls WHERE id=?",(row[0],)).fetchone()
                if match and match != (row[1],row[2],row[4]):
                    row = (None, *row[1:])
                dest.execute("INSERT OR REPLACE INTO ai_calls("+names+") VALUES("+",".join("?" for _ in row)+")",row)

    def choose_restore(self):
        require(not self.health(), "请先运行 stop.cmd 再恢复")
        remove_redirects(self.copies)
        choices = sorted(self.copies.glob("*.sqlite3"), reverse=True)
        require(choices, "尚无备份可恢复")
        for i,path in enumerate(choices,1):
            say(f"{i:>3}  {path.name}  {path.stat().st_size//1024} KB")
        index = int(input("输入备份编号，回车可取消 > ") or "0")
        if not index:
            return
        require(1 <= index <= len(choices), "编号无效")
        say("将替换本机数据库和模型设置，保留当前调用账目并禁用定时任务。只恢复可信备份。")
        if input("输入 RESTORE 确认 > ").strip() == "RESTORE":
            self.restore(choices[index-1].name)

    def status(self):
        active = self.health()
        say(f"AI Nexus 正在运行 · PID {active['pid']} · {self.url}" if active else "AI Nexus 后台未运行。")
        say(f"数据库 {self.db}\n日志 {self.log}")

    def doctor(self):
        say(f"项目 {ROOT}\nPython {sys.version.split()[0]} · {sys.executable}")
        say(f"桌面和网页入口 · Google Chrome  {browser() or '未找到，请安装谷歌浏览器'}")
        for cmd in ("git", "node"):
            exe = shutil.which(cmd)
            if not exe:
                say(f"{cmd} 未在 PATH 中找到")
                continue
            say(f"{cmd} {exe}")
        from nexus import providers
        info = providers._probe()
        say("Codex " + " ".join((info["path"], info["version"], info["status"])))
        subprocess.run([PY,"-I","-m","pip","check"], cwd=ROOT, check=True)
        subprocess.run([PY,"-I","-c","import httpx, docx, pypdf, sqlite3"],cwd=ROOT,check=True)
        if self.db.exists():
            with closing(sqlite_file(self.db)) as db:
                check_copy(db)
            say("数据库快速检查通过。")
        self.status()


def main():
    cmd = sys.argv[1] if len(sys.argv)>1 else "start"
    if cmd == "setup":
        return setup()
    if cmd == "_worker":
        from nexus.server import serve
        return serve(Path(sys.argv[2]).resolve(), int(sys.argv[3]))
    app = Launcher()
    if cmd in ("start","web"):
        app.show(cmd=="start")
    elif cmd=="service":
        app.service()
        app.status()
    elif cmd=="backup":
        say("本地数据库备份已完成 "+str(app.backup()))
    elif cmd=="restore":
        app.choose_restore()
    elif cmd=="test":
        subprocess.run([PY,"-X","utf8","-m","unittest","discover","-s","tests","-v"], cwd=ROOT, check=True)
    elif cmd=="logs":
        require(app.log.is_file(), "尚无服务日志")
        os.startfile(str(app.log))
    elif cmd=="shortcut":
        desktop_shortcut()
    elif cmd in ("doctor","status","stop"):
        getattr(app,cmd)()
    else:
        raise ValueError("未知启动命令")


if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        msg = f"AI Nexus · {type(exc).__name__}\n{exc}"
        if sys.stdout is None and os.name=="nt":
            ctypes.windll.user32.MessageBoxW(None,msg,"AI Nexus",0x10)
        else:
            say(msg)
        raise SystemExit(1)
