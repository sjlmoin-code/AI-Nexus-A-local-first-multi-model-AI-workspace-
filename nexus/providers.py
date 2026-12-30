"""Model gateway. All API calls pass through one transactional, per-task ledger."""
from __future__ import annotations

import asyncio
import ctypes
import json
import os
import re
import secrets
import shutil
import sqlite3
from . import tool_policy
import subprocess
import tempfile
import threading
import time
import unicodedata
from contextlib import contextmanager
from ctypes import wintypes
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_CEILING, ROUND_FLOOR, localcontext
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from .anthropic import ClaudeStream, ClaudeStreamError


class ProviderError(RuntimeError):
    """Safe for display. Never propagate arbitrary upstream text or CLI stderr."""


class BudgetError(ValueError):
    pass


_DB: Path
_UNIT = 1_000_000  # ledger integers, in millionths of one yuan
_RATES = ("input_rate", "cache_rate", "output_rate")
CURRENCIES = {
    "CNY": "人民币", "USD": "美元", "HKD": "港币", "EUR": "欧元", "JPY": "日元",
    "GBP": "英镑", "SGD": "新加坡元", "TWD": "新台币", "AUD": "澳元",
    "CAD": "加元", "KRW": "韩元",
}
_API = {
    "codex": ("Codex", "OpenAI", "auto", ""),
    "deepseek": ("DeepSeek", "DeepSeek", "deepseek-flash", "https://api.deepseek.com"),
    "openai": ("GPT", "OpenAI", "gpt-6-luna", "https://api.openai.com/v1"),
    "gemini": ("Gemini", "Google", "gemini-2.5-flash-lite",
               "https://generativelanguage.googleapis.com/v1beta/openai"),
    "qwen": ("通义千问", "Alibaba", "qwen3.8-flash", "https://dashscope.aliyuncs.com/compatible-mode/v1"),
    "custom": ("兼容接口", "OpenAI Compatible", "", ""),
    "mock": ("离线演练", "本地模拟", "mock", ""),
}
# Only _API represents built-in identities. Extra providers are templates
# until the user explicitly creates a profile with its own ID and permissions.
_TEMPLATES = {
    **_API,
    "claude": ("Claude", "Anthropic", "claude-haiku-4-5-20251001", "https://api.anthropic.com/v1"),
    "zhipu": ("智谱 GLM", "智谱", "glm-5.3-flash", "https://open.bigmodel.cn/api/paas/v4"),
    "minimax": ("MiniMax", "MiniMax", "MiniMax-M3.1-Flash", "https://api.minimax.cn/v1"),
    "kimi": ("Kimi", "月之暗面", "kimi-k3.1-pro", "https://api.moonshot.cn/v1"),
    "xai": ("Grok", "xAI", "grok-4.7", "https://api.grok.com/v1"),
    "stepfun": ("阶跃星辰", "StepFun", "step-3.7-flash", "https://api.stepfun.com/v1"),
}
# CNY / million tokens. Peak prices and planning rate of 8 CNY / USD (not live FX).
_PRICES = {
    ("deepseek", "deepseek-flash"): (2, 0.04, 8),
    ("deepseek", "deepseek-v4-pro"): (9, 0.30, 27),
    ("openai", "gpt-6-luna"): (0.80, 0.08, 4),
    ("openai", "gpt-6.1-terra"): (8, 0.40, 40),
    ("openai", "gpt-5.4-mini"): (6, 0.60, 36),
    ("gemini", "gemini-2.5-flash-lite"): (0.80, 0.08, 3.20),
    ("qwen", "qwen3.8-flash"): (0.80, 0.10, 2.70),
    ("zhipu", "glm-5.3-flash"): (0.80, 0.23, 2.80),
    ("minimax", "MiniMax-M3.1-Flash"): (1, 0.10, 4),
    ("kimi", "kimi-k3.1-pro"): (13, 1.30, 68),
    ("kimi", "kimi-k3"): (20, 2, 100),
    ("stepfun", "step-3.7-flash"): (1.35, .27, 8.10),
    ("stepfun", "step-3.5-flash"): (.70, .14, 2.10),
    ("stepfun", "step-3.5-flash-2603"): (.70, .14, 2.10),
    ("stepfun", "step-5"): (7, .70, 20),
    ("stepfun", "step-5-preview"): (7, .70, 20),
}
_GROK_USD = {
    "grok-4.7": (2, .50, 6), "grok-4.6": (2, .50, 6), "grok-4.5": (2, .30, 6),
    "grok-4.3": (1.25, .20, 2.50), "grok-4.20-0309-reasoning": (1.25, .20, 2.50),
    "grok-4.20-0309-non-reasoning": (1.25, .20, 2.50),
    "grok-4.20-multi-agent-0309": (1.25, .20, 2.50),
}
_HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_PROFILE_TYPES = frozenset(_TEMPLATES) - {"mock", "codex"}
_PUBLIC = ("id", "type", "name", "category", "instruction", "model", "base_url", "enabled")


def _now():
    return datetime.now().isoformat(timespec="seconds")


@contextmanager
def _sql(write=False):
    from .vault import connect
    con = connect(_DB, rows=True)
    try:
        with con:
            if write:
                con.execute("BEGIN IMMEDIATE")
            yield con
    finally:
        con.close()


def _add_default(db, mid, kind):
    """Use the built-in template, never another profile's settings or secret."""
    name, _, model, base = _TEMPLATES[kind]
    rates = _PRICES.get((kind, model), (None,) * 3)
    db.execute("""INSERT INTO ai_models
        (id,model,base_url,input_rate,cache_rate,output_rate,enabled,type,name,category)
        VALUES(?,?,?,?,?,?,1,?,?,?)""",
               (mid, model, base, *rates, kind, name, "agent" if kind == "codex" else "chat"))


privacy = None


def init(db_path):
    """Initialize once per backend startup, before starting workers."""
    global _DB, privacy
    privacy = None
    _DB = Path(db_path).resolve()
    with _sql(True) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS ai_models(
            id TEXT PRIMARY KEY, model TEXT NOT NULL, base_url TEXT NOT NULL,
            input_rate REAL, cache_rate REAL, output_rate REAL, enabled INTEGER NOT NULL,
            secret BLOB, verified INTEGER DEFAULT 0, revision INTEGER DEFAULT 0,
            type TEXT, name TEXT, category TEXT, instruction TEXT NOT NULL DEFAULT '')""")
        db.execute("CREATE TABLE IF NOT EXISTS ai_avatars(model_id TEXT PRIMARY KEY, image TEXT NOT NULL)")
        fields = {r[1] for r in db.execute("PRAGMA table_info(ai_models)")}
        if "connection_failed" not in fields:
            db.execute("ALTER TABLE ai_models ADD COLUMN connection_failed INTEGER NOT NULL DEFAULT 0")
        if "instruction" not in fields:
            db.execute("ALTER TABLE ai_models ADD COLUMN instruction TEXT NOT NULL DEFAULT ''")
        # NULL quote means the existing REAL columns are the original CNY prices.
        # A foreign quote keeps its source prices and manual FX together.
        for key in ("type", "name", "category", "quote", "permissions"):
            if key not in fields:
                db.execute(f"ALTER TABLE ai_models ADD COLUMN {key} TEXT")
        for mid, (name, *_) in _API.items():
            if not db.execute("SELECT 1 FROM ai_models WHERE id=?", (mid,)).fetchone():
                _add_default(db, mid, mid)
            else:
                db.execute("""UPDATE ai_models SET type=coalesce(type,?),name=coalesce(name,?),
                              category=coalesce(category,?) WHERE id=?
                              AND (type IS NULL OR name IS NULL OR category IS NULL)""",
                           (mid, name, "agent" if mid == "codex" else "chat", mid))
        # Only migrate untouched, unconfigured development defaults.
        db.execute("""UPDATE ai_models SET model='gpt-6-luna',input_rate=0.8,cache_rate=0.08,
            output_rate=4 WHERE id='openai' AND model='gpt-5-mini' AND revision=0 AND secret IS NULL""")
        # A new table keeps personal chat preferences out of provider requests,
        # profile() permissions, task templates, pricing and previous conversations.
        db.execute("""CREATE TABLE IF NOT EXISTS ai_chat_defaults(
            model_id TEXT PRIMARY KEY REFERENCES ai_models(id) ON DELETE CASCADE,
            options TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS ai_budget(
            id INTEGER PRIMARY KEY, monthly_limit INTEGER, subscription INTEGER)""")
        db.execute("INSERT OR IGNORE INTO ai_budget VALUES(1,?,0)", (150 * _UNIT,))
        db.execute("""CREATE TABLE IF NOT EXISTS ai_calls(
            id INTEGER PRIMARY KEY, created TEXT, model_id TEXT, model TEXT,
            task_id TEXT, input_tokens INTEGER, cached_tokens INTEGER,
            output_tokens INTEGER, cost INTEGER, reserved INTEGER, status TEXT,
            elapsed_ms INTEGER, error TEXT, cache_write_tokens INTEGER)""")
        if "cache_write_tokens" not in {r[1] for r in db.execute("PRAGMA table_info(ai_calls)")}:
            db.execute("ALTER TABLE ai_calls ADD COLUMN cache_write_tokens INTEGER")
        db.execute("CREATE INDEX IF NOT EXISTS ai_calls_task ON ai_calls(task_id)")
        db.execute("CREATE INDEX IF NOT EXISTS ai_calls_date ON ai_calls(created)")
        db.execute("CREATE INDEX IF NOT EXISTS ai_calls_pending ON ai_calls(id) WHERE status='pending'")
        db.execute("""UPDATE ai_calls SET status=CASE WHEN reserved>0 THEN 'pending'
            ELSE 'failed' END, error='上次服务中断，未收到最终结算' WHERE status='reserved'""")


class _Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def _dpapi(raw: bytes, encrypt: bool) -> bytes:
    if os.name != "nt":
        raise ProviderError("API 密钥需要 Windows 当前用户 DPAPI 保护")
    buf = (ctypes.c_ubyte * len(raw)).from_buffer_copy(raw)
    src, dst = _Blob(len(raw), buf), _Blob()
    crypto = ctypes.windll.crypt32
    f = crypto.CryptProtectData if encrypt else crypto.CryptUnprotectData
    # CRYPTPROTECT_UI_FORBIDDEN. No machine scope. No plaintext persistent fallback.
    ok = f(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(dst))
    ctypes.memset(buf, 0, len(raw))
    if not ok:
        raise ProviderError("Windows 密钥保护失败，请在原 Windows 账户登录或重新配置密钥")
    try:
        return ctypes.string_at(dst.data, dst.size)
    finally:
        ctypes.memset(dst.data, 0, dst.size)
        ctypes.windll.kernel32.LocalFree(dst.data)


def _number(value):
    try:
        n = Decimal(str(value))
    except InvalidOperation:
        raise ValueError("金额或费率需要有效数值") from None
    if not n.is_finite() or not 0 <= n <= 1000000:
        raise ValueError("金额或费率超出范围")
    return n


def _money(value, rounding=ROUND_FLOOR):
    return int((_number(value) * _UNIT).to_integral_value(rounding=rounding))


def _custom_base(url):
    p = urlsplit(url)
    if (not p.hostname or p.username is not None or p.password is not None or
            p.query or p.fragment or p.port == 0 or
            not re.fullmatch(r"[a-zA-Z0-9:./_\[\]-]{1,300}", url) or
            (p.scheme != "https" and not (
                p.scheme == "http" and p.hostname in ("127.0.0.1", "localhost", "::1")))):
        raise ValueError("兼容地址需要 HTTPS 或本机 HTTP，不能含凭据、参数或锚点")


def _possible_secret(value):
    return re.search(r"(?i)(?:(?:sk|xai)-[a-z0-9_-]{10,}|AIza[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}"
                     r"|(?:bearer\s+|(?:api[_ -]?key|token|authorization)\s*[:=]\s*)\S+)", value)


def _nickname(value, kind):
    if not isinstance(value, str):
        raise ValueError("模型名称需要文本")
    if any(unicodedata.category(c).startswith("C") or c in "<>" for c in value):
        raise ValueError("模型名称不可包含控制字符或标签")
    name = value.strip() or _TEMPLATES[kind][0]
    normalized = unicodedata.normalize("NFKC", name)
    if len(name) > 80:
        raise ValueError("模型名称不能超过 80 个字符")
    if _possible_secret(normalized) or re.search(r"[a-zA-Z0-9_+/=-]{32,}", normalized):
        raise ValueError("模型名称疑似含密钥，请只在密钥框中填写凭据")
    return name


def _instruction(value):
    if not isinstance(value, str) or len(value) > 2000:
        raise ValueError("专长和任务指引最多可填写 2000 个字符")
    if any(c not in "\r\n\t" and unicodedata.category(c) in ("Cc", "Cs") for c in value):
        raise ValueError("任务指引包含非法控制字符")
    if _possible_secret(unicodedata.normalize("NFKC", value)):
        raise ValueError("任务指引疑似包含密钥，请只在密钥框中填写凭据")
    return value.strip()


def _chat_defaults(kind, values):
    fields = {"system", "tokens", "budget", "timeout", "background", "thinking"}
    if not isinstance(values, dict) or not values.keys() <= fields:
        raise ValueError("对话偏好格式或选项无效")
    result = {}
    if "system" in values:
        text = values["system"]
        if not isinstance(text, str) or len(text) > 2000:
            raise ValueError("对话要求最多可填写 2000 个字符")
        if any(c not in "\r\n\t" and unicodedata.category(c) in ("Cc", "Cs") for c in text):
            raise ValueError("对话要求包含非法控制字符")
        if _possible_secret(unicodedata.normalize("NFKC", text)):
            raise ValueError("对话要求疑似包含密钥，请只在密钥框中填写凭据")
        result["system"] = text
    for field, low, high, label in (("tokens", 128, 8192, "输出 Token"),
                                    ("timeout", 15, 7200, "超时秒数"),
                                    ("budget", 0, 10000, "对话预算")):
        if field not in values:
            continue
        value = values[field]
        if type(value) not in (int, float, str) or (isinstance(value, str) and
                not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", value.strip())):
            raise ValueError(f"{label}需要有效数值")
        n = _number(value)
        if not low <= n <= high or (field != "budget" and n != n.to_integral_value()):
            raise ValueError(f"{label}应在 {low} 到 {high} 之间" +
                             ("，且必须是整数" if field != "budget" else ""))
        result[field] = float(n) if field == "budget" else int(n)
    for field in ("background", "thinking"):
        if field not in values:
            continue
        if type(values[field]) is not bool:
            raise ValueError("对话开关只能为布尔值")
        if field == "thinking" and kind != "deepseek":
            if values[field]:
                raise ValueError("仅 DeepSeek 支持此思考模式开关")
            continue
        result[field] = values[field]
    return result


def _load_defaults(db, cfg):
    row = db.execute("SELECT options FROM ai_chat_defaults WHERE model_id=?", (cfg["id"],)).fetchone()
    if row is None:
        return {}
    try:
        return _chat_defaults(cfg["type"], json.loads(row[0]))
    except (TypeError, ValueError, RecursionError):
        # An invalid row in an older/restored file must not grant background
        # execution or leak an unrecognized field through the settings page.
        return {}


def _price_number(value):
    """Validate form numbers before Decimal arithmetic or exposing them to JS."""
    if type(value) not in (float, int, str, Decimal) or (isinstance(value, str) and (
            len(value) > 80 or not re.fullmatch(
                r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", value.strip()))):
        raise ValueError("报价和汇率需要有效数值")
    number = _number(value)
    # Reject underflow and precision loss on the round trip through JSON numbers.
    if Decimal(str(float(number))) != number:
        raise ValueError("报价或汇率精度超出可保存范围")
    return number if number else Decimal(0)


def _quote(currency, fx_rate, source_rates):
    """Return source metadata for the form and precise CNY prices for the ledger."""
    if not isinstance(currency, str) or currency not in CURRENCIES:
        raise ValueError("请选择支持的报价币种")
    if not isinstance(source_rates, dict) or set(source_rates) != set(_RATES):
        raise ValueError("请确认输入、缓存读取和输出三项报价")
    fx = _price_number(fx_rate)
    if currency == "CNY" and fx != 1:
        raise ValueError("人民币汇率固定为 1")
    if fx <= 0:
        raise ValueError("请填写正的人民币兑换汇率")
    source = {k: _price_number(source_rates[k]) for k in _RATES}
    # The two inputs each fit a round-trippable JSON number. Do not round the
    # product to a ledger unit until charging for the entire request.
    with localcontext(prec=48):
        rates = tuple(_number(n * fx) for n in source.values())
    if any(n and not float(n) for n in rates):
        raise ValueError("折算的人民币费率过小")
    meta = dict(currency=currency, fx_rate=float(fx),
                source_rates={k: float(n) for k, n in source.items()})
    return meta, rates


def _load_quote(row):
    raw = row.pop("quote")
    if raw is None:
        row.update(currency="CNY", fx_rate=1, source_rates={k: row[k] for k in _RATES})
        return
    try:
        meta, rates = _quote(**json.loads(raw))
        if meta["currency"] == "CNY" or any(float(n) != row[k] for k, n in zip(_RATES, rates)):
            raise ValueError
    except (TypeError, ValueError, RecursionError):
        raise ProviderError("原币报价与人民币费率不一致，请核对模型配置") from None
    row.update(meta)
    # SQLite REAL values remain available to legacy consumers. Billing uses
    # the exact Decimal product, including when the REAL column rounded it.
    row.update(zip(_RATES, rates))


def _check_rates(kind, base, rates):
    if min(rates[0], rates[2]) < Decimal("0.000001") and not (
            kind == "custom" and urlsplit(base).hostname in ("127.0.0.1", "localhost", "::1")
            and rates == (0, 0, 0)):
        raise ValueError("远程模型的人民币输入和输出费率须至少为 0.000001")


def _pricing(cfg, data, model, base, changed, adding):
    sent = {k: _price_number(data[k]) for k in _RATES if k in data}
    previous = {k: float(cfg[k]) if cfg[k] is not None else None for k in _RATES}
    same_prices = all(float(n) == previous[k] for k, n in sent.items())
    legacy = "currency" not in data and "fx_rate" not in data
    currency = data.get("currency", cfg["currency"])
    if changed and legacy:
        currency = "CNY"
    elif not changed and cfg["currency"] != "CNY":
        # The old form posts CNY prices. A plain toggle, a repost of the model
        # snapshot or a legacy save of unchanged prices must not apply FX twice.
        if currency == cfg["currency"] and data.get("source_rates") == cfg["source_rates"]:
            sent = {k: n for k, n in sent.items() if float(n) != previous[k]}
        elif legacy and same_prices:
            sent = {}
        elif legacy and len(sent) == len(_RATES):
            currency = "CNY"
    if not isinstance(currency, str) or currency not in CURRENCIES:
        raise ValueError("请选择支持的报价币种")
    same_currency = currency == cfg["currency"]
    default_fx = cfg["fx_rate"] if same_currency else None
    fx = data.get("fx_rate", 1 if currency == "CNY" else default_fx)
    if fx is None:
        raise ValueError("请填写 1 单位外币可兑换的人民币金额")
    preset = _PRICES.get((cfg["type"], model)) if changed else None
    if preset and currency == "CNY":
        source = dict(zip(_RATES, preset))
        # Old forms could submit Flash prices when switching to Pro.
        if data.get("confirmed_rates") is True or ((adding or not legacy) and not same_prices):
            source.update(sent)
    else:
        if (changed or not same_currency) and len(sent) != len(_RATES):
            raise ValueError("更换币种、接口或模型时必须确认三项原币报价")
        source = {**cfg["source_rates"], **sent}
    meta, rates = _quote(currency, fx, source)
    _check_rates(cfg["type"], base, rates)
    raw = None if currency == "CNY" else json.dumps(meta, allow_nan=False)
    return tuple(map(float, rates)), raw


def _config(db, mid):
    row = (db.execute("SELECT * FROM ai_models WHERE id=?", (mid,)).fetchone()
           if isinstance(mid, str) else None)
    if not row:
        raise ValueError("未知模型")
    row = dict(row)
    kind = row["type"]
    if mid in _API:
        if mid != kind:
            raise ProviderError("预设模型类型不匹配")
    elif kind not in _PROFILE_TYPES or not re.fullmatch(kind + "_[0-9a-f]{16}", mid):
        raise ProviderError("模型配置与供应商类型不匹配")
    if kind != "custom" and row["base_url"] != _TEMPLATES[kind][3]:
        raise ProviderError("预设模型地址不匹配，拒绝请求")
    _load_quote(row)
    row["permissions"] = tool_policy.decode(row["permissions"])
    return row


def _binding(mid, base):
    return f"nexus:{mid}:{base}\0".encode()


def _ids(db):
    extras = [r[0] for r in db.execute("SELECT id FROM ai_models ORDER BY rowid") if r[0] not in _API]
    return [*_API, *extras]


def model_ids():
    """Stable IDs for authorization checks, including currently disabled profiles."""
    with _sql() as db:
        return _ids(db)


def suggested_rates():
    """Return built-in estimates only, never rates from other accounts."""
    return {kind: {model: dict(zip(_RATES, values))
                   for (source, model), values in _PRICES.items() if source == kind}
            for kind in _PROFILE_TYPES}


def presets():
    """Factory defaults only. No lookup of any user profiles or local secrets."""
    templates = {
        kind: dict(type=kind, name=name, provider=vendor, category="chat", model=model,
                   base_url=base, **dict(zip(_RATES, _PRICES.get((kind, model), (None,) * 3))))
        for kind, (name, vendor, model, base) in _TEMPLATES.items() if kind in _PROFILE_TYPES
    }
    templates["claude"].update(currency="USD", fx_rate=None,
                               source_rates=dict(input_rate=1, cache_rate=.10, output_rate=5))
    templates["xai"].update(currency="USD", fx_rate=None,
                            source_rates=dict(zip(_RATES, _GROK_USD[templates["xai"]["model"]])))
    return templates


def profile(mid):
    """A minimal projection, without CLI probing, credential state or rates."""
    with _sql() as db:
        cfg = _config(db, mid)
        return {k: bool(cfg[k]) if k == "enabled" else cfg[k] for k in (*_PUBLIC, "permissions")}


def _avatar(value):
    """Accept only a bounded canvas thumbnail and strip image metadata."""
    import base64
    import io
    from PIL import Image
    prefix="data:image/png;base64,"
    try:
        if not isinstance(value,str) or len(value)>180000 or not value.startswith(prefix):
            raise ValueError
        source=base64.b64decode(value[len(prefix):],validate=True)
        with Image.open(io.BytesIO(source),formats=["PNG"]) as image:
            if image.size!=(160,160) or image.is_animated:
                raise ValueError
            clean=Image.new("RGBA",image.size)
            clean.paste(image.convert("RGBA"))
            buffer=io.BytesIO()
            clean.save(buffer,"WEBP",quality=92)
        return "data:image/webp;base64,"+base64.b64encode(buffer.getvalue()).decode("ascii")
    except (ValueError,OSError,Image.DecompressionBombError,SyntaxError) as exc:
        raise ValueError("头像图片无效") from exc


def configure(data):
    mid = data["id"]
    with _sql(True) as db:
        adding = mid == "new"
        if adding:
            kind = data.get("type")
            if not isinstance(kind, str) or kind not in _PROFILE_TYPES:
                raise ValueError("只支持新增 API 模型配置")
            mid = f"{kind}_{secrets.token_hex(8)}"
            _add_default(db, mid, kind)
        cfg = _config(db, mid)
        kind = cfg["type"]
        if data.get("type", kind) != kind:
            raise ValueError("不能更改已有模型的供应商类型，请新增配置")
        defaults = _load_defaults(db, cfg)
        if "avatar" in data:
            if not adding and data.get("revision")!=cfg["revision"]:
                raise ValueError("模型配置已变化，请刷新后重试。")
            if data["avatar"] is None:
                db.execute("DELETE FROM ai_avatars WHERE model_id=?", (mid,))
            else:
                db.execute("INSERT OR REPLACE INTO ai_avatars VALUES(?,?)", (mid,_avatar(data["avatar"])))
        if "permissions" in data:
            rights = tool_policy.normalize(data["permissions"])
            if not adding and rights!=cfg["permissions"] and data.get("revision",cfg["revision"])!=cfg["revision"]:
                raise ValueError("模型配置已变化，请刷新后重试。")
            db.execute("UPDATE ai_models SET permissions=? WHERE id=?", (json.dumps(rights),mid))
        if "chat_defaults" in data:
            defaults.update(_chat_defaults(kind, data["chat_defaults"]))
            db.execute("""INSERT INTO ai_chat_defaults(model_id,options) VALUES(?,?)
                ON CONFLICT(model_id) DO UPDATE SET options=excluded.options""",
                       (mid, json.dumps(defaults, ensure_ascii=False, allow_nan=False)))
        name = _nickname(data.get("name", cfg["name"]), kind)
        instruction = _instruction(data.get("instruction", cfg["instruction"]))
        category = data.get("category", cfg["category"])
        if category not in ("agent", "chat"):
            raise ValueError("请选择聊天或智能体分类")
        if kind != "custom" and data.get("base_url") not in (None, "", cfg["base_url"]):
            raise ValueError("预设供应商的接口地址固定，请使用自定义配置")
        model = str(data.get("model", cfg["model"])).strip()
        if kind == "mock":
            model = "mock"
        if kind in ("mock", "codex") or (mid == "custom" and not model):
            if (data.get("currency", "CNY") != "CNY" or _price_number(data.get("fx_rate", 1)) != 1
                    or any(data.get(k) is not None for k in _RATES)):
                raise ValueError("请先选择需要按量计费的 API 模型")
        # The empty built-in compatibility slot may also be renamed before setup.
        if (mid == "custom" and not model and not cfg["model"] and
                not data.get("base_url") and not data.get("key")):
            db.execute("""UPDATE ai_models SET name=?,category=?,instruction=?,enabled=?,revision=revision+1
                          WHERE id=?""", (name, category, instruction,
                                          bool(data.get("enabled", cfg["enabled"])), mid))
            return _present(_config(db, mid), defaults)
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}", model):
            raise ValueError("请填写有效的模型 ID")
        base = cfg["base_url"]
        if kind == "custom":
            base = str(data.get("base_url", base)).strip().rstrip("/")
            _custom_base(base)
        if _possible_secret(model) or _possible_secret(base):
            raise ValueError("模型名称或地址疑似包含密钥，请只在密钥框中填写凭据")
        # A new base must never inherit a key authorized for another server.
        changed = base != cfg["base_url"] or model != cfg["model"]
        secret = cfg["secret"] if base == cfg["base_url"] and not data.get("clear_key") else None
        if data.get("key") and kind not in ("codex", "mock"):
            key = data["key"].strip()
            if not re.fullmatch(r"[!-~]{4,2048}", key):
                raise ValueError("密钥格式错误，请检查空白和非英文字符")
            if any(key in public for public in (name, model, base, instruction, defaults.get("system", ""))):
                raise ValueError("请勿在公开字段重复填写密钥")
            secret = _dpapi(_binding(mid, base) + key.encode("ascii"), True)
        rates = tuple(cfg[k] for k in _RATES)
        quote = None
        if kind not in ("mock", "codex"):
            rates, quote = _pricing(cfg, data, model, base, changed, adding)
        same = not changed and secret == cfg["secret"]
        verified = cfg["verified"] if same else 0
        if not same:
            db.execute("UPDATE ai_models SET connection_failed=0 WHERE id=?", (mid,))
        db.execute("""UPDATE ai_models SET model=?,base_url=?,input_rate=?,cache_rate=?,
            output_rate=?,quote=?,enabled=?,secret=?,verified=?,name=?,category=?,instruction=?,revision=revision+1
            WHERE id=?""",
                   (model, base, *rates, quote, bool(data.get("enabled", cfg["enabled"])), secret, verified,
                    name, category, instruction, mid))
        saved = _config(db, mid)
    return _present(saved, defaults)


def delete_profile(db, mid, revision):
    """Remove one local profile inside the caller's job/grant transaction."""
    cfg = _config(db, mid)
    if type(revision) is not int or revision != cfg["revision"]:
        raise ValueError("模型配置已变化，请刷新后重试。")
    db.execute("DELETE FROM ai_chat_defaults WHERE model_id=?", (mid,))
    db.execute("DELETE FROM ai_avatars WHERE model_id=?", (mid,))
    db.execute("DELETE FROM ai_models WHERE id=?", (mid,))
    if mid in _API:
        # Startup maintains these fixed templates. Keep the replacement inert.
        _add_default(db, mid, mid)
        db.execute("UPDATE ai_models SET enabled=0,revision=? WHERE id=?", (revision + 1, mid))
    elif db.execute("SELECT 1 FROM ai_calls WHERE model_id=? LIMIT 1", (mid,)).fetchone() or db.execute(
            "SELECT 1 FROM nx_jobs WHERE instr(spec,?) OR instr(state,?) LIMIT 1",
            (json.dumps(mid), json.dumps(mid))).fetchone():
        db.execute("INSERT INTO nx_removed_models(id,name,type,model,category) VALUES (?,?,?,?,?)",
                   tuple(cfg[k] for k in ("id", "name", "type", "model", "category")))


def settings(data):
    with _sql(True) as db:
        for key in ("monthly_limit", "subscription"):
            if key in data:
                db.execute(f"UPDATE ai_budget SET {key}=? WHERE id=1", (_money(data[key]),))
    return stats()


def reconcile(id, cost):
    """Manual reconciliation after checking a vendor's statement."""
    with _sql(True) as db:
        if not db.execute("""UPDATE ai_calls SET cost=?,status='reconciled'
            WHERE id=? AND status='pending'""", (_money(cost, ROUND_CEILING), id)).rowcount:
            raise ValueError("只能核销待核对的调用记录")
    return stats()


def _total(db, clause, value):
    return db.execute(f"""SELECT coalesce(sum(coalesce(cost,reserved)),0) FROM ai_calls
                        WHERE {clause}""", (value,)).fetchone()[0]


def _rates(cfg, incoming):
    prices = tuple(_number(cfg[k]) for k in _RATES)
    # Recheck restored data before a zero reserve could bypass paid budgets.
    _check_rates(cfg["type"], cfg["base_url"], prices)
    first, hit, last = prices
    # The saved quote has no provenance flag. Only recognize the published
    # short USD triple, exact model and native gateway. Never write a multiplier
    # back to the profile: reserve and settlement use independent token counts.
    kind = cfg["type"]
    gpt6 = kind == "openai" and cfg["model"].startswith("gpt-6")
    if (not gpt6 and kind in ("claude", "gemini", "openai", "xai") and cfg.get("currency") == "USD"
            and cfg["base_url"] == _TEMPLATES[kind][3] and cfg.get("fx_rate")
            and isinstance(cfg.get("source_rates"), dict)):
        source = tuple(cfg["source_rates"].get(k) for k in _RATES)
        if kind == "xai":
            # Grok doubles all three rates starting at 200,000 input tokens (inclusive).
            tier = (199999, 2, 2) if _GROK_USD.get(cfg["model"]) == source else None
        else:
            from .prices_global import standard_tier
            tier = standard_tier(kind, cfg["model"], source)
        if tier and incoming > tier[0]:
            _, base = _quote("USD", cfg["fx_rate"], cfg["source_rates"])
            if base == prices:
                first, hit, last = first * tier[1], hit * tier[1], last * tier[2]
    write = first
    if gpt6:
        if incoming > 272000:
            first, hit, last = first * 2, hit * 2, last * Decimal("1.5")
        write = first * Decimal("1.25")
    elif cfg["type"] == "claude":
        # Standard 5-minute cache creation. We never opt into one-hour caching.
        write = first * Decimal("1.25")
    return first, hit, last, write


def _reserve(cfg, task_id, task_limit, prompt, max_tokens):
    amt = 0
    if cfg["id"] not in ("mock", "codex"):
        input_bound = len(prompt.encode("utf-8")) + 1024
        if cfg["type"] == "xai":
            # Both Grok endpoints limit visible output only. This allowance is an
            # estimate, not a ceiling. The multi-agent low setting uses four agents.
            model = cfg["model"]
            if model != "grok-4.3" and "-non-reasoning" not in model:
                max_tokens += 4096
            if "-multi-agent" in model:
                input_bound *= 4
                max_tokens *= 4
        with localcontext(prec=48, rounding=ROUND_CEILING):
            first, hit, last, write = _rates(cfg, input_bound)
            amt = int((max(first, hit, write) * input_bound + last * max_tokens)
                      .to_integral_value(rounding=ROUND_CEILING))
    with _sql(True) as db:
        stamp = _now()
        if cfg["revision"] != _config(db, cfg["id"])["revision"]:
            raise ProviderError("模型配置刚刚变更，请重新提交")
        if amt:
            limit = db.execute("SELECT monthly_limit FROM ai_budget WHERE id=1").fetchone()[0]
            if _total(db, "created GLOB ?", stamp[:7] + "*") + amt > limit:
                raise BudgetError(f"本月额度不足，本次需预留 ¥{amt/_UNIT:.6f}")
            if _total(db, "task_id=?", str(task_id)) + amt > _money(task_limit):
                raise BudgetError(f"任务额度不足，本次需预留 ¥{amt/_UNIT:.6f}")
        call_id = db.execute("""INSERT INTO ai_calls(created,model_id,model,task_id,reserved,status)
                VALUES(?,?,?,?,?,'reserved')""", (stamp, cfg["id"], cfg["model"], str(task_id), amt)).lastrowid
        return call_id, amt


def _tokens(usage):
    def token(value):
        return value if type(value) is int and 0 <= value <= 1_000_000_000 else None
    incoming = token(usage.get("input_tokens", usage.get("prompt_tokens")))
    outgoing = token(usage.get("output_tokens", usage.get("completion_tokens")))
    cached = token(usage.get("prompt_cache_hit_tokens", usage.get("cached_input_tokens")))
    for key in ("prompt_tokens_details", "input_tokens_details"):
        if cached is None and isinstance(usage.get(key), dict):
            cached = token(usage[key].get("cached_tokens"))
    if cached is None:
        cached = token(usage.get("cached_tokens"))
    if cached is not None and (incoming is None or cached > incoming):
        cached = None
    return incoming, cached, outgoing


def _finish(cfg, call_id, amt, usage, error, elapsed):
    incoming, cached, outgoing = _tokens(usage)
    details = usage.get("input_tokens_details") or usage.get("prompt_tokens_details")
    written = usage.get("cache_write_input_tokens")
    if isinstance(details, dict):
        written = details.get("cache_write_tokens", written)
    if type(written) is not int or incoming is None or not 0 <= written <= incoming - (cached or 0):
        written = None
    cost = None
    if cfg["id"] == "mock":
        status, cost = ("failed" if error else "mock"), 0
    elif cfg["id"] == "codex":
        status = "failed" if error else "subscription"
    elif incoming and outgoing is not None and not error:
        with localcontext(prec=48, rounding=ROUND_CEILING):
            first, hit, last, write = _rates(cfg, incoming)
            if cached is None:
                first = max(first, hit)
            if written is None:
                first = max(first, write)
            amount = (first * (incoming - (cached or 0) - (written or 0)) +
                      write * (written or 0) + hit * (cached or 0) + last * outgoing)
            if cfg["type"] == "claude" and written:
                # Anthropic reports 1h writes as a subset of all writes, at 2x in total.
                amount += (first * 2 - write) * usage.get("cache_write_1h_tokens", 0)
            # The Responses API can report the full charge for this one request,
            # inclusive of reasoning, subagents and discounts. 10^10 ticks = USD 1.
            ticks = usage.get("cost_in_usd_ticks")
            if (cfg["type"] == "xai" and cfg.get("currency") == "USD"
                    and type(ticks) is int and 0 <= ticks <= 10**15):
                amount = Decimal(ticks) * Decimal(str(cfg["fx_rate"])) * _UNIT / 10**10
            cost, status = int(amount.to_integral_value(rounding=ROUND_CEILING)), "estimated"
    elif amt:
        status = "pending"
    else:
        status, cost = ("failed" if error else "local"), 0
    with _sql(True) as db:
        db.execute("""UPDATE ai_calls SET input_tokens=?,cached_tokens=?,output_tokens=?,
            cost=?,status=?,elapsed_ms=?,error=?,cache_write_tokens=? WHERE id=?""",
                   (incoming, cached, outgoing, cost, status, elapsed, error, written, call_id))
        # Track completed attempts for this configuration only. A budget refusal or
        # user cancellation says nothing about the connection.
        if cfg["id"] != "mock" and error != "调用已取消":
            db.execute("UPDATE ai_models SET verified=?, connection_failed=? WHERE id=? AND revision=?",
                       (int(not error), int(bool(error)), cfg["id"], cfg["revision"]))


def stats():
    with _sql() as db:
        db.execute("BEGIN")
        stamp = _now()
        month = stamp[:7] + "*"
        budget, subscription = db.execute("SELECT monthly_limit,subscription FROM ai_budget").fetchone()
        # ISO timestamps use the BINARY date index. Keep all amounts in integer units.
        used, today, pending, count, tokens = db.execute("""
            SELECT coalesce(sum(coalesce(cost,reserved)),0),
                   coalesce(sum(coalesce(cost,reserved)) FILTER (WHERE created GLOB ?),0),
                   coalesce(sum(coalesce(cost,reserved)) FILTER (WHERE status IN ('reserved','pending')),0),
                   count(*),sum(coalesce(input_tokens,0)+coalesce(output_tokens,0))
            FROM ai_calls WHERE created GLOB ?""", (stamp[:10]+"*", month)).fetchone()
        by_model = []
        for item in db.execute("""SELECT model_id,model,count(*) AS calls,
                sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens,
                sum(cached_tokens) AS cached_tokens,sum(cache_write_tokens) AS cache_write_tokens,
                round(avg(elapsed_ms)) AS avg_ms, sum(cost) AS cost,
                sum(CASE WHEN status IN ('reserved','pending') THEN reserved ELSE 0 END) AS pending,
                sum(error IS NOT NULL) AS failures
            FROM ai_calls WHERE created GLOB ? GROUP BY model_id,model ORDER BY calls DESC""", (month,)):
            data = dict(item)
            if data["cost"] is not None:
                data["cost"] /= _UNIT
            data["pending"] /= _UNIT
            by_model.append(data)
        rows = []
        for row in db.execute("""SELECT * FROM ai_calls WHERE id IN (
                SELECT id FROM ai_calls WHERE status='pending'
                UNION SELECT id FROM (SELECT id FROM ai_calls ORDER BY id DESC LIMIT 300)
            ) ORDER BY id DESC"""):
            data = dict(row)
            for k in ("cost", "reserved"):
                if data[k] is not None:
                    data[k] /= _UNIT
            rows.append(data)
    return dict(monthly_limit=budget / _UNIT, subscription=subscription / _UNIT,
                month=used / _UNIT, today=today / _UNIT, remaining=max(0, budget-used) / _UNIT,
                pending=pending / _UNIT, tokens=tokens or 0, count=count, rows=rows, by_model=by_model)


def _find_codex():
    path = shutil.which("codex.exe")
    if path and Path(path).parent.resolve() != Path.cwd().resolve():
        return str(Path(path).resolve())
    # The desktop MSI/Appx resource directory may be missing from Explorer's PATH.
    if os.name == "nt":
        ps = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        try:
            root = subprocess.check_output(
                [str(ps), "-NoProfile", "-NonInteractive", "-Command",
                 "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation"],
                stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=8,
                creationflags=_HIDDEN).decode(errors="replace").strip()
            exe = Path(root) / "app/resources/codex.exe"
            if root and exe.is_absolute() and exe.is_file():
                return str(exe)
        except (OSError, subprocess.SubprocessError):
            pass
        # Official npm binary, invoked directly instead of via a cmd wrapper.
        npm = Path(os.environ.get("APPDATA", "")) / "npm/node_modules/@openai/codex"
        for exe in npm.glob("**/vendor/*windows*/codex/codex.exe"):
            if exe.is_file():
                return str(exe.resolve())
    return ""


def _env():
    # Let Codex handle its own ChatGPT authentication. No API-key fallback.
    return {k: v for k, v in os.environ.items() if
            (not k.upper().startswith(("OPENAI_", "CODEX_")) or k.upper() == "CODEX_HOME")
            and not k.upper().endswith(("_KEY", "_SECRET", "_TOKEN", "_PASSWORD"))}


_probe_lock = threading.Lock()
_last_probe = (0, {})


def _probe(refresh=False):
    global _last_probe
    with _probe_lock:
        if not refresh and _last_probe[1] and time.monotonic() - _last_probe[0] < 90:
            return _last_probe[1]
        path = _find_codex()
        info = dict(path=path, version="", ready=False, status="未检测到 Codex CLI")
        if path:
            try:
                def read(*args):
                    result = subprocess.run([path, *args], env=_env(), stdin=subprocess.DEVNULL,
                                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                            timeout=10, creationflags=_HIDDEN)
                    return result.returncode, result.stdout.decode(errors="replace")
                version = re.search(r"codex-cli [\d.a-zA-Z+-]+", read("--version")[1])
                code, login = read("login", "status")
                ok = not code and "logged in using chatgpt" in login.lower()
                info.update(version=version[0] if version else "", ready=ok,
                            status="已登录 ChatGPT" if ok else "需要 CLI 使用 ChatGPT 登录")
            except (OSError, subprocess.SubprocessError):
                info["status"] = "无法执行 Codex CLI"
        _last_probe = (time.monotonic(), info)
        return info


def _local(cfg):
    return cfg["type"] == "custom" and urlsplit(cfg["base_url"]).hostname in (
        "127.0.0.1", "::1", "localhost")


def _present(cfg, defaults):
    row = {k: cfg[k] for k in (*_PUBLIC, "currency", "fx_rate", "source_rates", "permissions")}
    row.update({k: float(cfg[k]) if cfg[k] is not None else None for k in _RATES})
    row["revision"] = cfg["revision"]
    row["chat_defaults"] = defaults
    keyed = bool(cfg["secret"])
    row.update(provider=_TEMPLATES[cfg["type"]][1], has_key=keyed, builtin=cfg["id"] in _API,
               ready=keyed or _local(cfg), enabled=bool(cfg["enabled"]),
               verified=bool(cfg["verified"]), connection_failed=bool(cfg.get("connection_failed")), path="", version="")
    row["status"] = "已配置" if row["ready"] else "未配置"
    if row["id"] == "codex" and row["enabled"]:
        if privacy and privacy.cfg['local']:
            row.update(ready=False,status='纯本地模式已停用 Codex')
        else:
            row.update(_probe())
    elif row["id"] == "mock":
        row.update(ready=True, status="本地模拟 · 无真实模型")
    if not row["enabled"]:
        row.update(status="已停用", ready=False)
    elif row["ready"] and row["connection_failed"]:
        row["status"] = "连接异常"
    elif row["verified"] and row["ready"]:
        row["status"] = "已验证"
    return row


def models():
    with _sql() as db:
        db.execute("BEGIN")
        rows = [_config(db, mid) for mid in _ids(db)]
        settings_rows = [(row, _load_defaults(db, row)) for row in rows]
        avatars=dict(db.execute("SELECT model_id,image FROM ai_avatars"))
    result=[_present(row, defaults) for row, defaults in settings_rows]
    for row in result:
        if row["id"] in avatars:
            row["avatar"]=avatars[row["id"]]
    return result


def _codex_command(path, folder, model):
    cmd = [path, "-a", "never", "exec", "--ignore-user-config", "--json", "--no-subagents",
           "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "-C", str(folder)]
    # Process-scoped configuration. No URL override or authentication material.
    for option in ('forced_login_method="chatgpt"', 'model_provider="nexus"',
                   'model_providers.nexus.name="OpenAI"',
                   'model_providers.nexus.requires_openai_auth=true',
                   'model_providers.nexus.supports_websockets=false',
                   'model_providers.nexus.stream_max_retries=0',
                   'model_providers.nexus.request_max_retries=0',
                   'web_search="disabled"', 'memories.use_memories=false',
                   'project_doc_max_bytes=0', 'skills.bundled.enabled=false',
                   'model_reasoning_effort="low"'):
        cmd.extend(("-c", option))
    for feature in ("shell_tool", "memories", "view_image", "browser_use", "computer_use",
                    "apps", "plugins", "hooks", "js_repl", "multi_agent", "multi_agent_v2",
                    "image_generation", "host_skills_read"):
        cmd.extend(("--disable", feature))
    if model != "auto":
        cmd.extend(("-m", model))
    return cmd + ["-"]


def _parse_codex(out, usage):
    text, done = "", False
    for line in out.splitlines():
        if not line.strip():
            continue
        event = json.loads(line)
        kind = event.get("type")
        item = event.get("item", {})
        if item.get("type") in {"command_execution", "file_change", "mcp_tool_call", "web_search",
                                "collab_tool_call", "dynamic_tool_call"}:
            raise ProviderError("Codex 返回不允许的工具事件，拒绝采纳")
        if kind == "item.completed" and item.get("type") == "agent_message":
            if item.get("phase") in (None, "final_answer"):
                text = item.get("text", "")
        elif kind == "turn.completed":
            done = True
            usage.update(event.get("usage") or {})
        elif kind == "turn.failed":
            raise ProviderError("Codex 调用失败，请检查订阅限额、模型与网络")
    if not done or not text.strip():
        raise ProviderError("Codex 未返回完整公开回答")
    return text


def _codex(cfg, prompt, max_tokens, timeout, emit, cancelled, usage):
    info = _probe()
    if not info["ready"]:
        raise ProviderError(info["status"])
    with tempfile.TemporaryDirectory(prefix="seat-", dir=_DB.parent) as folder:
        args = _codex_command(info["path"], folder, cfg["model"])
        payload = (f"只分析提供的内容，不使用任何工具、文件、命令或个人记忆。"
                   f"仅输出公开结论，控制在 {max_tokens} token 内。\n" + prompt).encode()
        with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, cwd=folder, env=_env(),
                              creationflags=_HIDDEN) as proc:
            try:
                deadline = time.monotonic() + timeout
                while True:
                    if cancelled():
                        raise ProviderError("调用已取消")
                    if time.monotonic() >= deadline:
                        raise TimeoutError("Codex 超时")
                    try:
                        out, _ = proc.communicate(input=payload, timeout=.2)
                        break
                    except subprocess.TimeoutExpired:
                        payload = None
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.communicate()
        if proc.returncode:
            raise ProviderError("Codex 执行失败，请核查 CLI 版本、模型、登录方式、订阅限额及网络")
        text = _parse_codex(out, usage)
        if cancelled():
            raise ProviderError("调用已取消")
        emit(text)
        return text


def _request(cfg, prompt, max_tokens, thinking):
    mid, model, base = cfg["type"], cfg["model"], cfg["base_url"]
    if mid == "xai":
        body = dict(model=model, input=[{"role": "user", "content": prompt}],
                    store=False, stream=True, max_output_tokens=max_tokens)
        if model in ("grok-4.7", "grok-4.6", "grok-4.5") or "-multi-agent" in model:
            body["reasoning"] = {"effort": "low"}
        elif model == "grok-4.3":
            body["reasoning"] = {"effort": "none"}
        return base + "/responses", body
    if mid == "openai":
        body = dict(model=model, input=prompt, store=False, stream=True, max_output_tokens=max_tokens)
        if ("openai", model) in _PRICES:
            body["service_tier"] = "default"
            body["reasoning"] = {"effort": "medium" if thinking else "none"}
        return base + "/responses", body
    if mid == "custom":
        _custom_base(base)
    body = dict(model=model, messages=[{"role": "user", "content": prompt}],
                stream=True, max_tokens=max_tokens)
    if mid == "claude":
        return base + "/messages", body
    if mid == "stepfun":
        # StepFun emits cumulative usage through the stop chunk without stream_options.
        if model in ("step-5", "step-5-preview", "step-3.7-flash", "step-3.5-flash-2603"):
            body["reasoning_effort"] = "low"
        return base + "/chat/completions", body
    body["stream_options"] = {"include_usage": True}
    if mid == "deepseek":
        body["thinking"] = {"type": "enabled" if thinking else "disabled"}
    elif mid == "qwen":
        # DashScope may bill a separate thinking budget in addition to max_tokens.
        body["enable_thinking"] = False
    elif mid == "zhipu":
        body["stream_options"] = {"chunk_include_usage": True}
        if model.lower().startswith(("glm-5.3", "glm-5.4")):
            body["reasoning_effort"] = "high" if thinking else "low"
    elif mid in ("minimax", "kimi"):
        body["max_completion_tokens"] = body.pop("max_tokens")
        # These models require reasoning. Only the final answer is public.
        if model.lower().startswith(("minimax-m3.1-flash", "minimax-m4", "kimi-k3")):
            body["reasoning_effort"] = "high" if thinking else "low"
    return base + "/chat/completions", body


class _PublicText:
    """Suppress legacy inline reasoning tags, even when split across SSE chunks."""
    tags = tuple(f"<{slash}{kind}>" for slash in ("", "/")
                 for kind in ("think", "thinking", "reasoning", "analysis"))
    marker = re.compile("|".join(tags), re.I)

    def __init__(self):
        self.partial = ""
        self.hidden = []

    def feed(self, text):
        text = self.partial + text
        self.partial = ""
        pos, visible = 0, []
        for match in self.marker.finditer(text):
            if not self.hidden:
                visible.append(text[pos:match.start()])
            tag = match[0].lower()
            if tag.startswith("</"):
                if not self.hidden or self.hidden.pop() != tag:
                    raise ProviderError("模型返回了不匹配的思考分隔符，未采纳")
            elif len(self.hidden) < 32:
                self.hidden.append("</" + tag[1:])
            else:
                raise ProviderError("模型回复嵌套过深，未采纳")
            pos = match.end()
        end = text.rfind("<", pos)
        if end >= 0 and len(text) - end < 12 and any(tag.startswith(text[end:].lower()) for tag in self.tags):
            self.partial, text = text[end:], text[:end]
        if not self.hidden:
            visible.append(text[pos:])
        return "".join(visible)


def _grok_usage(raw):
    """Grok may report visible output and billable reasoning as disjoint counts."""
    if not isinstance(raw, dict):
        return {}
    incoming, _, outgoing = _tokens(raw)
    details = raw.get("output_tokens_details") or {}
    if incoming is None or outgoing is None or not isinstance(details, dict):
        return {}
    reasoning = details.get("reasoning_tokens", raw.get("reasoning_tokens", 0))
    if type(reasoning) is not int or not 0 <= reasoning <= 1_000_000_000:
        return {}
    total = raw.get("total_tokens", incoming + outgoing + reasoning)
    if (type(total) is not int or total < incoming + max(outgoing, reasoning)
            or total - incoming > 1_000_000_000):
        return {}
    return {**raw, "output_tokens": total - incoming}


async def _response(response, cfg, usage, emit, cancelled, key):
    """Only final-answer text is public. The SSE transport can contain other fields."""
    if response.status_code != 200:
        code = response.status_code
        advice = {400: "请检查模型名称、输入长度与参数", 401: "密钥无效",
                  402: "余额不足", 403: "无权访问", 404: "地址或模型不存在",
                  429: "超过速率或额度限制"}.get(code, "上游未成功响应")
        raise ProviderError(f"HTTP {code} · {advice}")
    parts, done, size, tail = [], False, 0, ""
    kind = cfg["type"]
    claude = ClaudeStream() if kind == "claude" else None
    visible = _PublicText() if kind in ("claude", "minimax", "zhipu", "kimi", "xai", "stepfun") else None
    stopped = False
    async for line in response.aiter_lines():
        if cancelled():
            raise ProviderError("调用已取消")
        size += len(line)
        if size > 12_000_000:
            raise ProviderError("上游响应超过安全长度")
        if not line.startswith("data:"):
            continue
        raw = line[5:].strip()
        if not raw:
            continue
        if raw == "[DONE]":
            if kind not in ("openai", "claude", "xai"):
                done = visible is None or stopped
            break
        event = json.loads(raw)
        if event.get("error") or event.get("type") == "error":
            raise ProviderError("服务商返回了流式错误")
        text = ""
        if claude:
            try:
                text = claude.feed(event, usage)
            except ClaudeStreamError as exc:
                raise ProviderError(str(exc)) from None
            if claude.done:
                done = True
                break
        elif kind in ("openai", "xai"):
            typ = event.get("type")
            if typ == "response.output_text.delta":
                text = event.get("delta")
            elif typ == "response.completed":
                final = event["response"]
                if final.get("error") or final.get("status", "completed") != "completed":
                    raise ProviderError("服务商未生成完整回答，请检查额度与输出长度")
                raw_usage = final.get("usage") or {}
                usage.update(_grok_usage(raw_usage) if kind == "xai" else raw_usage)
                done = True
                break
            elif typ in ("response.failed", "response.incomplete"):
                raise ProviderError("服务商未生成完整回答，请检查额度与输出长度")
            elif kind == "xai" and typ in ("response.output_item.added", "response.output_item.done"):
                if (event.get("item") or {}).get("type", "").endswith("_call"):
                    raise ProviderError("模型要求调用工具，未执行")
        else:
            if kind == "minimax" and (event.get("base_resp") or {}).get("status_code", 0) not in (0, "0"):
                raise ProviderError("MiniMax 返回了流式错误，请检查账户和请求参数")
            if event.get("usage"):
                if kind in ("zhipu", "stepfun"):
                    # GLM and StepFun stream cumulative counts, including partial chunks.
                    usage.clear()
                usage.update(event["usage"])
            for choice in event.get("choices") or []:
                if choice.get("index", 0) != 0:
                    continue
                reason = choice.get("finish_reason")
                if reason not in (None, "", "stop"):
                    raise ProviderError("输出被截断、过滤或要求调用工具，未采纳")
                if reason == "stop":
                    stopped = True
                    if kind in ("zhipu", "stepfun") and not event.get("usage"):
                        # A previous chunk was only a partial count. Wait for a
                        # final accounting chunk or keep the reserve pending.
                        usage.clear()
                delta = choice.get("delta") or {}
                if visible and (delta.get("tool_calls") or delta.get("function_call")):
                    raise ProviderError("模型要求调用工具，未执行")
                text = delta.get("content")
        if text:
            if not isinstance(text, str):
                raise ProviderError("模型输出格式不支持")
            if visible:
                text = visible.feed(text)
            # A misconfigured upstream can echo an Authorization header even in
            # the content field. Keep a possible key prefix between chunks.
            text = tail + text
            tail = ""
            if key:
                text = text.replace(key, "[已遮盖]")
                prefix = text.find(key[0], max(0, len(text) - len(key) + 1))
                while prefix >= 0:
                    if key.startswith(text[prefix:]):
                        text, tail = text[:prefix], text[prefix:]
                        break
                    prefix = text.find(key[0], prefix + 1)
            if text:
                parts.append(text)
                emit(text)
    if visible and (visible.hidden or visible.partial):
        raise ProviderError("模型返回了不完整的思考分隔符，未采纳")
    if tail:
        parts.append(tail)
        emit(tail)
    result = "".join(parts)
    if not done or not result.strip():
        raise ProviderError("响应流中断或无公开回答，未作为完整回答采纳")
    return result


async def _invoke(cfg, prompt, max_tokens, timeout, emit, cancelled, usage, key, thinking):
    url, body = _request(cfg, prompt, max_tokens, thinking)
    headers = {"Accept": "text/event-stream"}
    if cfg["type"] == "claude":
        headers.update({"x-api-key": key, "anthropic-version": "2026-10-21"})
    elif key:
        headers["Authorization"] = "Bearer " + key
    # No redirects, proxy secrets, or automatic replay of a potentially billed POST.
    async def send():
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False, trust_env=False) as client:
            if cancelled():
                raise ProviderError("调用已取消")
            async with client.stream("POST", url, headers=headers, json=body) as response:
                return await _response(response, cfg, usage, emit, cancelled, key)

    async with asyncio.timeout(timeout):
        active = asyncio.create_task(send())
        try:
            while not active.done():
                if cancelled():
                    raise ProviderError("调用已取消")
                await asyncio.wait({active}, timeout=.15)
            return active.result()
        finally:
            if not active.done():
                active.cancel()
                await asyncio.gather(active, return_exceptions=True)


def call(model_id, prompt, *, task_id, task_limit, max_tokens=2048, timeout=150,
         emit=lambda text: None, cancelled=lambda: False, cwd=None, thinking=False):
    """Explicit mock only. Never silently substitute a model or a provider."""
    if cwd is not None:
        raise ValueError("模型不能直接访问项目目录，请由工程模块提交受控源码并应用差异")
    max_tokens = int(max_tokens)
    timeout = float(timeout)
    if not 1 <= max_tokens <= 16384 or not 0 < timeout <= 3600:
        raise ValueError("输出范围为 1～16384，超时应在 3600 秒以内")
    if not prompt.strip() or len(prompt.encode()) > 320000:
        raise ValueError("内容为空或超过 320000 字节，请缩短上下文")
    with _sql() as db:
        cfg = _config(db, model_id)
    if not cfg["enabled"]:
        raise ProviderError("该模型已停用")
    key = ""
    if model_id not in ("mock", "codex"):
        if cfg["secret"]:
            raw = _dpapi(cfg["secret"], False)
            binding = _binding(model_id, cfg["base_url"])
            if not raw.startswith(binding):
                raise ProviderError("密钥与接口不匹配，请重新配置")
            key = raw[len(binding):].decode("ascii")
        elif not _local(cfg):
            raise ProviderError("请先在「模型使用」的模型卡片设置中配置密钥")
    if cancelled():
        raise ProviderError("调用已取消")
    if privacy:
        privacy.approve(cfg,prompt,cancelled,timeout)
    call_id, amt = _reserve(cfg, task_id, task_limit, prompt, max_tokens)
    start, usage, error = time.monotonic(), {}, None
    try:
        if model_id == "codex":
            return _codex(cfg, prompt, max_tokens, timeout, emit, cancelled, usage)
        if model_id == "mock":
            if prompt.startswith("NEXUS_MEETING="):
                from .meeting import mock_reply
            else:
                from .debate import mock_reply
            text = mock_reply(prompt)
            for i in range(0, len(text), 20):
                if cancelled():
                    raise ProviderError("调用已取消")
                emit(text[i:i+20])
                time.sleep(.025)
            return text
        return asyncio.run(_invoke(cfg, prompt, max_tokens, timeout, emit, cancelled, usage, key, thinking))
    except (TimeoutError, httpx.TimeoutException):
        error = "模型调用超时，未自动重发"
        raise TimeoutError(error) from None
    except ProviderError as exc:
        error = str(exc)
        raise
    except Exception:
        error = "模型连接或响应异常，请检查网络和模型设置"
        raise ProviderError(error) from None
    finally:
        _finish(cfg, call_id, amt, usage, error, int((time.monotonic()-start)*1000))
