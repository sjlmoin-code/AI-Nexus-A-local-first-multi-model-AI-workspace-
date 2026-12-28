"""Opt-in, pinned Windows x64 CPU runtime. Model installation is never implicit."""
from __future__ import annotations

import atexit
import ctypes
import hashlib
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.request import urlopen
import zipfile


MODEL = "Qwen3-0.6B-Q8_0"
GGUF = MODEL + ".gguf"
ZIP = "llama-b13526-bin-win-cpu-x64.zip"
HOST, PORT = "127.0.0.1", 18768
BASE = f"http://{HOST}:{PORT}/v1"
FILES = {
    "LICENSE-llama-MIT.txt": (
        "https://raw.githubusercontent.com/ggml-org/llama.cpp/b13526/LICENSE",
        1078, "94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d"),
    "LICENSE-Qwen-Apache2.txt": (
        "https://www.apache.org/licenses/LICENSE-2.0.txt",
        11358, "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"),
    ZIP: (
        "https://github.com/ggml-org/llama.cpp/releases/download/b13526/" + ZIP,
        27726376, "143ba3c139075cff930f65b2a8a042e4fdfbb1494df7d594e785d2d8a5477be2"),
    GGUF: (
        "https://modelscope.cn/models/Qwen/Qwen3-0.6B-GGUF/resolve/master/" + GGUF,
        639446688, "9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031"),
}
_lock = threading.RLock()
_child = None
_owner = None
_job = None


def _plain(path):
    if path.is_symlink() or path.is_junction():
        raise ValueError("本地模型拒绝链接或目录联接")
    return path


def _root(data):
    data = _plain(Path(data)).resolve()
    return _plain(data / "local-model")


def _check(path, size, digest):
    if not _plain(path).is_file() or path.stat().st_size != size:
        raise ValueError(f"本地模型文件缺失或不完整 {path.name}，请参阅 docs/本地千问.md")
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError(f"本地模型文件校验失败 {path.name}，请参阅 docs/本地千问.md")


def _verify(root, *, extract=False):
    for filename, (_, size, digest) in FILES.items():
        _check(root / filename, size, digest)
    bin_dir = _plain(root / "llama")
    with zipfile.ZipFile(root / ZIP) as archive:
        names = set(archive.namelist())
        if any(Path(name).name != name or ":" in name for name in names):
            raise ValueError("压缩包路径不符合要求")
        if not bin_dir.exists() and extract:
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                stage = Path(tmp) / "llama"
                archive.extractall(stage)
                stage.rename(bin_dir)
        if not bin_dir.is_dir() or {p.name for p in bin_dir.iterdir()} != names:
            raise ValueError("本地推理目录内容不匹配，请参阅 docs/本地千问.md")
        # Verify extracted binaries every time, including every DLL beside the EXE.
        for name in names:
            with archive.open(name) as source:
                digest = hashlib.file_digest(source, "sha256").hexdigest()
            _check(bin_dir / name, archive.getinfo(name).file_size, digest)
    return bin_dir / "llama-server.exe"


def install(data):
    """Only called from install-qwen.cmd. Never replace existing user files."""
    root = _root(data)
    root.mkdir(parents=True, exist_ok=True)
    for name, (url, size, digest) in FILES.items():
        target = _plain(root / name)
        if target.exists():
            _check(target, size, digest)
            print("已有校验通过的文件", name)
            continue
        print("下载", name, "约", round(size / 1_000_000, 1), "MB", flush=True)
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            pending = Path(tmp) / name
            with urlopen(url, timeout=75) as response, pending.open("xb") as out:
                if response.status != 200 or not response.url.startswith("https://"):
                    raise ValueError("官方地址返回异常")
                while chunk := response.read(1024 * 1024):
                    if out.tell() + len(chunk) > size:
                        raise ValueError("响应超过预定文件大小")
                    out.write(chunk)
                    if out.tell() % (32 * 1024 * 1024) == 0:
                        print("已下载", out.tell() // 1024**2, "MiB", flush=True)
            _check(pending, size, digest)
            pending.rename(target)
    _verify(root, extract=True)
    print("校验完成。请在「模型使用」的「接入选项」手动启动本地千问。")


def _options():
    return ["--model", str(Path("..") / GGUF), "--alias", MODEL, "--host", HOST,
            "--port", str(PORT), "--offline", "--no-ui", "--no-agent", "--no-ui-mcp-proxy",
            "--no-slots", "--no-cache-prompt", "--no-cache-idle-slots", "--cache-ram", "0",
            "--reasoning", "off", "--reasoning-format", "deepseek", "--no-context-shift",
            "--ctx-size", "16384", "--parallel", "1", "--threads", "4", "--threads-http", "3",
            "--temp", "0.35", "--top-p", "0.80", "--n-predict", "8192", "--log-disable"]


def _job_for(proc):
    """Windows closes the private job handle on a crash and reaps this child."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = ctypes.c_void_p
    handle = kernel.CreateJobObjectW(None, None)
    if not handle:
        raise ValueError("无法创建 Windows 作业对象")
    job = ctypes.c_void_p(handle)
    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION on Windows x64. LimitFlags at offset 16.
    info = ctypes.create_string_buffer(144)
    ctypes.c_uint32.from_buffer(info, 16).value = 0x2000  # KILL_ON_JOB_CLOSE
    if not (kernel.SetInformationJobObject(job, 9, ctypes.byref(info), len(info)) and
            kernel.AssignProcessToJobObject(job, ctypes.c_void_p(int(proc._handle)))):
        kernel.CloseHandle(job)
        raise ValueError("当前运行环境不允许托管本地模型子进程")
    return job


def _healthy():
    con = http.client.HTTPConnection(HOST, PORT, timeout=1)
    try:
        con.request("GET", "/v1/models")
        r = con.getresponse()
        if r.status != 200:
            return False
        return any(m.get("id") == MODEL for m in json.loads(r.read(65000)).get("data", []))
    except (OSError, http.client.HTTPException, ValueError, AttributeError, TypeError):
        return False
    finally:
        con.close()


def running(data):
    with _lock:
        return _owner == _root(data) and _child is not None and _child.poll() is None


def status(data):
    try:
        root = _root(data)
        if running(data):
            return "运行中 · 127.0.0.1:18768 · 仅本机 CPU"
        if (not all(_plain(root / name).is_file() for name in FILES)
                or not _plain(root / "llama").joinpath("llama-server.exe").is_file()):
            return "未安装 · 请运行 install-qwen.cmd"
        return "已安装 · 未启动"
    except (ValueError, OSError):
        return "未安装或路径异常 · 参阅 docs/本地千问.md"


def _cleanup():
    global _child, _owner, _job
    with _lock:
        if _child is not None:
            if _child.poll() is None:
                _child.kill()
            _child.wait(timeout=10)
        if _job is not None:
            ctypes.windll.kernel32.CloseHandle(_job)
            _job = None
        _owner = _child = None


atexit.register(_cleanup)


def stop(data):
    with _lock:
        if _owner == _root(data):
            _cleanup()


def start(data):
    global _child, _owner, _job
    cfg = dict(id="custom", model=MODEL, base_url=BASE, input_rate=0, cache_rate=0,
               output_rate=0, clear_key=True, enabled=True)
    if os.name != "nt" or sys.maxsize < 2**32:
        raise ValueError("可选推理引擎要求 Windows x64")
    with _lock:
        if running(data):
            return cfg
        if _child is not None and _child.poll() is None:
            raise ValueError("已有另一个数据目录的本地模型")
        _cleanup()
        root = _root(data)
        if not root.is_dir():
            raise ValueError("本地千问未安装，请运行 install-qwen.cmd")
        exe = _verify(root)
        try:
            with socket.socket() as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                s.bind((HOST, PORT))
        except OSError:
            raise ValueError("127.0.0.1:18768 已被占用，无法安全启动本地千问") from None
        env = {k: v for k, v in os.environ.items()
               if k.upper() in {"WINDIR", "SYSTEMROOT", "TEMP", "TMP", "LOCALAPPDATA", "USERPROFILE"}}
        env["PATH"] = os.pathsep.join((str(exe.parent), str(Path(os.environ["SystemRoot"]) / "System32")))
        try:
            _child = subprocess.Popen([str(exe), *_options()], env=env, cwd=exe.parent,
                                      stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
            _owner, _job = root, _job_for(_child)
            deadline = time.monotonic() + 80
            while _child.poll() is None and time.monotonic() < deadline:
                if _healthy() and _child.poll() is None:
                    return cfg
                time.sleep(.25)
            raise ValueError("本地千问加载失败，请检查可用内存和 CPU，参阅 docs/本地千问.md")
        except BaseException:
            _cleanup()
            raise


if __name__ == "__main__":
    if sys.argv[1:] != ["install"]:
        sys.exit("请使用 install-qwen.cmd 安装可选本地模型")
    try:
        install(Path(__file__).resolve().parents[1] / "data")
    except (OSError, ValueError, zipfile.BadZipFile, http.client.HTTPException) as exc:
        print("安装失败", str(exc) if isinstance(exc, ValueError) else type(exc).__name__)
        sys.exit("请检查网络、磁盘和文件完整性，参阅 docs/本地千问.md")
