"""Explicit, read-only account discovery. Never used for public pricing or at startup."""
from __future__ import annotations

import base64
import json
import re
from time import monotonic

import httpx

from . import providers as p


SUPPORTED = frozenset({"openai", "claude", "gemini", "deepseek", "kimi", "minimax",
                       "xai", "stepfun", "custom"})
_ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}")
_NON_CHAT = re.compile(
    r"(?:^|[./:_-])(?:embedding[s]?|embed|rerank(?:er)?|moderation|whisper|tts|asr|stt|"
    r"transcribe|transcription|audio|voice|speech|realtime|live|image|imagen|video|music|"
    r"dall-e|sora|veo|ocr|deep-research|search-preview|instruct-legacy)(?:[./:_-]|$)", re.I)
_FAMILIES = {
    "openai": r"(?:ft:)?(?:gpt-|chatgpt-|codex-|o[1-9](?:-|$))",
    "claude": r"claude-",
    "deepseek": r"deepseek-",
    "minimax": r"(?:MiniMax-M[0-9]|DeepSeek-Flash$)",
    "kimi": r"(?:kimi-|moonshot-)",
    "xai": r"grok-(?!imagine(?:[.-]|$))",
    "stepfun": r"step-[0-9]",
}


def _access(data):
    if (not isinstance(data, dict) or data.get("confirmed") is not True or
            not data.keys() <= {"provider", "id", "base_url", "key", "confirmed"}):
        raise ValueError("请先确认向服务商查询账号型号")
    kind, mid = data.get("provider"), data.get("id")
    if not isinstance(kind, str) or kind not in SUPPORTED or not isinstance(mid, str):
        raise ValueError("该配置不支持查询账号型号")
    key, base = data.get("key", ""), data.get("base_url", "")
    if not isinstance(base, str) or not isinstance(key, str):
        raise ValueError("接口地址或密钥格式无效")
    key, base = key.strip(), base.strip().rstrip("/")
    if kind == "custom":
        try:
            p._custom_base(base)
        except ValueError:
            raise ValueError("请填写有效的 HTTPS 或本机回环接口基址") from None
        if p._possible_secret(base):
            raise ValueError("请勿把密钥填入接口地址")
    else:
        official = p._TEMPLATES[kind][3]
        if base and base != official:
            raise ValueError("该供应商仅支持固定的官方接口")
        base = official
    if mid != "new":
        with p._sql() as db:
            cfg = p._config(db, mid)
        if cfg["type"] != kind:
            raise ValueError("配置与供应商不一致")
        if not key and cfg["secret"]:
            if cfg["base_url"] != base:
                raise ValueError("更换接口后不会沿用密钥，请为新地址另填密钥")
            raw = p._dpapi(cfg["secret"], False)
            binding = p._binding(mid, base)
            if not raw.startswith(binding):
                raise ValueError("密钥与配置或接口不匹配")
            try:
                key = raw[len(binding):].decode("ascii")
            except UnicodeError:
                raise ValueError("已保存的密钥格式无效") from None
    if not key and not p._local(dict(type=kind, base_url=base)):
        raise ValueError("请先填写 API Key")
    if key and (not re.fullmatch(r"[!-~]{4,2048}", key) or (kind == "custom" and key in base)):
        raise ValueError("请检查密钥格式，避免在接口地址中填写密钥")
    return kind, base, key


def _markers(key):
    """Common forms in which an upstream might reflect a request credential."""
    if not key:
        return ()
    raw = key.encode("ascii")
    markers = [key, raw.hex(), base64.b64encode(raw).decode().rstrip("="),
               base64.urlsafe_b64encode(raw).decode().rstrip("=")]
    if len(key) >= 16:
        markers.extend((key[:12], key[-12:]))
    return tuple(x.lower() for x in markers)


def _secret(text, markers):
    value = text.lower()
    return (p._possible_secret(text) or value.startswith(("sk-", "xai-", "aiza", "ghp_", "bearer", "akia")) or
            any(marker in value for marker in markers))


def _chat_id(kind, entry, markers):
    if not isinstance(entry, dict):
        return None
    if kind == "gemini":
        methods, name = entry.get("supportedGenerationMethods"), entry.get("name")
        if (not isinstance(methods, list) or "generateContent" not in methods
                or not isinstance(name, str) or not name.startswith("models/")):
            return None
        mid = name.removeprefix("models/")
    else:
        mid = entry.get("id")
    if (not isinstance(mid, str) or not _ID.fullmatch(mid) or "//" in mid or ".." in mid
            or _secret(mid, markers) or _NON_CHAT.search(mid)):
        return None
    if kind in _FAMILIES and not re.match(_FAMILIES[kind], mid, re.I):
        return None
    if kind == "openai" and "instruct" in mid.lower():
        return None
    return mid


class _Failure(Exception):
    """A diagnostic generated locally without upstream text, URLs or credentials."""


def _page(client, url, headers, params, deadline):
    with client.stream("GET", url, headers=headers, params=params) as response:
        code = response.status_code
        if code != 200:
            hint = {401: "请核对密钥", 403: "请核对账号权限", 404: "接口未提供型号列表",
                    429: "访问频率受限，请稍后再试"}.get(code, "未能获取型号列表")
            raise _Failure(f"HTTP {code} · {hint}")
        mime = response.headers.get("content-type", "").split(";")[0].strip().lower()
        if (mime != "application/json" or
                response.headers.get("content-encoding", "identity").lower() != "identity"):
            raise _Failure("型号列表不是受支持的 JSON 响应")
        body = bytearray()
        for chunk in response.iter_bytes(16384):
            if monotonic() >= deadline or len(body) + len(chunk) > 2_000_000:
                raise _Failure("读取型号列表超时或响应过大")
            body.extend(chunk)
    result = json.loads(body.decode("utf-8"))
    if (not isinstance(result, dict) or result.get("error")
            or (result.get("base_resp") or {}).get("status_code", 0) not in (0, "0")):
        raise _Failure("服务商未返回有效的型号列表")
    return result


def _read(kind, base, key):
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    url, params = base + "/models", {}
    if kind == "gemini":
        # Native listing includes supportedGenerationMethods and accepts a
        # header key, so the credential never appears in URLs or access logs.
        url = "https://generativelanguage.googleapis.com/v1beta/models"
        headers["x-goog-api-key"] = key
        params = {"pageSize": 500}
    elif kind == "claude":
        headers.update({"x-api-key": key, "anthropic-version": "2026-10-21"})
        params = {"limit": 500}
    elif key:
        headers["Authorization"] = "Bearer " + key
    ids, seen, markers = {}, set(), _markers(key)
    deadline = monotonic() + 15
    with httpx.Client(timeout=7, follow_redirects=False, trust_env=False) as client:
        for _ in range(8):
            client.cookies.clear()
            result = _page(client, url, headers, params, deadline)
            items = result.get("models" if kind == "gemini" else "data")
            if not isinstance(items, list) or len(items) > 5000:
                raise _Failure("型号列表为空、格式不兼容或数量过多")
            for entry in items:
                mid = _chat_id(kind, entry, markers)
                if mid:
                    ids[mid] = None
                    if len(ids) > 5000:
                        raise _Failure("型号列表数量过多")
            if kind == "claude" and result.get("has_more") is True:
                param, cursor = "after_id", result.get("last_id")
            elif kind == "gemini" and result.get("nextPageToken"):
                param, cursor = "pageToken", result["nextPageToken"]
            else:
                return list(ids)
            if (not isinstance(cursor, str) or not re.fullmatch(r"[A-Za-z0-9=+_/.:~-]{1,2048}", cursor)
                    or _secret(cursor, markers) or cursor in seen or monotonic() >= deadline):
                raise _Failure("服务商返回的分页信息异常或已超时")
            seen.add(cursor)
            params[param] = cursor
    raise _Failure("型号列表页数超过上限")


def list_ids(data):
    """Read chat-capable IDs only, without persisting credentials or account results."""
    kind, base, key = _access(data)
    try:
        return _read(kind, base, key)
    except _Failure as exc:
        raise ValueError(str(exc)) from None
    except Exception:
        # Includes malformed JSON, connector error strings and response headers.
        raise ValueError("无法读取账号型号，请核对接口、网络和账号权限") from None
