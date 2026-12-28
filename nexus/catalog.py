"""Public model prices for the local editor. Never send a key or a model ID here."""
from __future__ import annotations

from datetime import datetime
from functools import lru_cache
import json
from pathlib import Path
import re
import threading
import time
from urllib.parse import urlsplit

import httpx


# Match the exact vendor and region. No routing via proxies selling the same model.
DIRECTORY = "https://models.dev/api.json"
SOURCES = dict(openai="openai", claude="anthropic", gemini="google", qwen="alibaba-cn",
               kimi="moonshotai-cn", zhipu="zhipuai", minimax="minimax-cn", deepseek="deepseek",
               xai="xai", stepfun="stepfun")
_REGIONS = {"xai":"https://api.grok.com/v1", "stepfun":"https://api.stepfun.com/v1"}
RATES = ("input_rate", "cache_rate", "output_rate")
_locks = {k: threading.Lock() for k in (*SOURCES, "supplement")}
_cache = {}
_attempts = {}
_last_refresh = {}


@lru_cache(maxsize=1)
def seed():
    """Immediately usable public IDs even on an offline first run. No stored user data."""
    try:
        return json.loads(Path(__file__).with_name("catalog_ids.json").read_text(encoding="utf8"))
    except (OSError, ValueError):
        return {}


def _module(kind):
    if kind == "qwen":
        from . import prices_qwen as mod
    elif kind in ("openai", "claude", "gemini"):
        from . import prices_global as mod
    elif kind in ("xai", "stepfun"):
        from . import prices_extra as mod
    else:
        from . import prices_cn as mod
    return mod


def _fetch(url, allowed):
    if url not in allowed or urlsplit(url).scheme != 'https':
        raise ValueError("未登记的价目地址")
    headers = {"Accept": "application/json" if url == DIRECTORY else
               "text/markdown, text/html;q=0.9" if ".md" in url else "text/html,application/xhtml+xml"}
    limit = 16_000_000 if url == DIRECTORY else 5_000_000
    start = time.monotonic()
    # Public documentation uses the user's normal HTTPS network settings.
    # Requests containing credentials go through a separate, direct-only client.
    with httpx.stream("GET", url, headers=headers, follow_redirects=False, trust_env=True,
                      timeout=10 if url == DIRECTORY else 8) as response:
        response.raise_for_status()
        body = bytearray()
        for part in response.iter_bytes(65536):
            if time.monotonic() - start > 16 or len(body) + len(part) > limit:
                raise ValueError("价目表超时或体积过大")
            body.extend(part)
    return bytes(body)


def _valid_id(mid):
    return (isinstance(mid, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}", mid)
            and not mid.lower().startswith(("sk-", "ghp_", "aiza")))


def _clean(mid, row, domains):
    if not _valid_id(mid) or not isinstance(row, dict) or row.get("currency") not in ("CNY", "USD"):
        return None
    url = row.get("url", "")
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.netloc not in domains:
        return None
    prices = {k: row.get(k) for k in RATES}
    if any(x is not None and (type(x) not in (int, float) or not 0 <= x <= 1_000_000)
           for x in prices.values()):
        return None
    return dict(id=mid, currency=row["currency"], url=url, source=str(row["source"])[:40],
                note=str(row.get("note") or "")[:220], **prices)


def _official(kind):
    mod = _module(kind)
    allowed = mod.ALLOWED_URLS
    rows = mod.load(kind, lambda url: _fetch(url, allowed))
    domains = {urlsplit(url).netloc for url in allowed}
    return [item for mid, row in rows.items() if (item := _clean(mid, row, domains))]


def _supplement():
    """Optional secondary directory. Never mix vendors or overwrite official rows."""
    doc = json.loads(_fetch(DIRECTORY, {DIRECTORY}))
    by_kind = {}
    for kind, key in SOURCES.items():
        rows = []
        vendor = doc.get(key, {})
        if kind in _REGIONS and str(vendor.get("api","")).rstrip("/") != _REGIONS[kind]:
            continue
        for mid, entry in vendor.get("models", {}).items():
            if kind == "xai" and not mid.startswith("grok-"):
                continue
            if kind == "stepfun" and (not mid.startswith("step-") or "audio" in mid):
                continue
            if not isinstance(entry, dict) or entry.get("status") in ("retired", "deprecated"):
                continue
            modes, cost = entry.get("modalities") or {}, entry.get("cost") or {}
            if ("text" not in modes.get("input", ()) or "text" not in modes.get("output", ())
                    or re.search(r"embed|rerank|realtime|image-gen|transcrib|\btts\b|moderation|deep-research",
                                 mid, re.I)):
                continue
            # The directory publishes USD equivalents even for Chinese providers.
            row = dict(currency="USD", source="models.dev 参考价", url="https://models.dev/",
                       note="第三方美元参考价，可能与账号所在地区或档位不同。请核对。",
                       input_rate=cost.get("input"), output_rate=cost.get("output"),
                       cache_rate=cost.get("cache_read"))
            item = _clean(mid, row, {"models.dev"})
            if item and item["input_rate"] and item["output_rate"]:
                rows.append(item)
        if rows:
            by_kind[kind] = rows
    return by_kind


def lookup(kind, refresh=False, supplement=False):
    """Fetch public rows together so the picker and its prices use one observation."""
    if (not isinstance(kind, str) or kind not in SOURCES or
            type(refresh) is not bool or type(supplement) is not bool):
        raise ValueError("请选择可查询公开价格的供应商")
    key = "supplement" if supplement else kind
    with _locks[key]:
        now = time.monotonic()
        cached = _cache.get(key)
        last = _attempts.get(key, -float("inf"))
        # Share requests across open editor windows. Refresh may bypass a good cache.
        force = refresh and now - _last_refresh.get(key, -float("inf")) >= 15
        if force or (now - last >= 15 and (not cached or now - cached[0] >= 600)):
            if refresh:
                _last_refresh[key] = now
            try:
                rows = _supplement() if supplement else _official(kind)
                if not rows:
                    raise ValueError("未读取到型号")
                cached = (time.monotonic(), datetime.now().isoformat(timespec="minutes"), rows)
                _cache[key] = cached
                _attempts[key] = cached[0]
            except (ValueError, TypeError, AttributeError, KeyError, IndexError, OSError,
                    httpx.HTTPError, ArithmeticError, RecursionError):
                _attempts[key] = time.monotonic()
        stale = cached is None or _attempts[key] > cached[0]
        models = (cached[2].get(kind, []) if supplement else cached[2]) if cached else []
        return dict(provider=kind, models=models, stale=stale or not models,
                    checked_at=cached[1] if cached else None)

