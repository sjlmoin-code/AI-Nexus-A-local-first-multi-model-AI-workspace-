"""Chrome discovery and external web links. Standard library only for launch.py."""
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit


def browser():
    """Use installed Google Chrome for both launch modes. Never search the working directory."""
    for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        root = os.environ.get(key)
        if root and Path(root).is_absolute():
            path = Path(root) / "Google/Chrome/Application/chrome.exe"
            if path.is_file():
                return path
    return _registered_chrome()


def _registered_chrome():
    if os.name != "nt":
        return None
    import winreg
    key = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe"
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        try:
            with winreg.OpenKey(hive, key) as registration:
                value, kind = winreg.QueryValueEx(registration, None)
            if kind in (winreg.REG_SZ, winreg.REG_EXPAND_SZ):
                path = Path(os.path.expandvars(value.strip().strip('"')))
                if path.is_absolute() and path.name.lower() == "chrome.exe" and path.is_file():
                    return path
        except OSError:
            continue
    return None


def open_tab(url):
    """Give one web URL to normal Chrome, never the isolated AI Nexus profile."""
    invalid = "只支持不含账号密码的 HTTP 或 HTTPS 网页链接。"
    if (not isinstance(url, str) or not 1 <= len(url) <= 8192
            or not url.isprintable() or any(c.isspace() for c in url)
            or '"' in url or '\\' in url):
        raise ValueError(invalid)
    try:
        parts = urlsplit(url)
        port = parts.port
        host = parts.hostname
    except ValueError:
        raise ValueError(invalid) from None
    # The client sends the browser's canonical href (IDN hostnames are punycode).
    if (parts.scheme not in ("http", "https") or not host or parts.username is not None
            or not re.fullmatch(r"(?:[a-zA-Z0-9._-]+|\[[0-9a-fA-F:.]+\])(?::[0-9]+)?", parts.netloc)
            or not host.strip(".") or port == 0):
        raise ValueError(invalid)
    exe = browser()
    if not exe:
        raise ValueError("未找到 Google Chrome，请检查安装后重试。")
    try:
        # A plain URL is handed to the running browser. Do not request --new-window,
        # --app, or a specific profile. Do not copy cookies or log the clicked URL.
        subprocess.Popen([exe, url], shell=False, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        raise ValueError("无法在常用 Chrome 中打开链接，请复制网址后重试。") from None
    return True
