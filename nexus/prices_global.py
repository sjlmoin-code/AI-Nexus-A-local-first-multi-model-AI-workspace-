"""Parse public, first-party USD text prices. The caller owns all networking.

The English Markdown endpoints expose the actual pricing tables without
JavaScript, login cookies or client-side tab selection. Never follow links in
their contents or infer a model ID from a marketing label alone.
"""
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
import re

from lxml import etree, html


_OPENAI = "https://developers.openai.com/api/docs/pricing.md"
_CLAUDE = "https://platform.claude.com/docs/en/about-claude/pricing.md"
_STATUS = "https://platform.claude.com/docs/en/about-claude/model-deprecations.md"
_GEMINI = "https://aistudio.google.com/docs/pricing.md?hl=en"
ALLOWED_URLS = frozenset((_OPENAI, _CLAUDE, _STATUS, _GEMINI))
_USD = r"\$([0-9]{1,6}(?:\.[0-9]{1,12})?)"
_NONCHAT = re.compile(r"(?:^|-)(?:audio|image|images|live|tts|transcribe|translate|embedding|"
                      r"realtime|robotics|omni|decision|streaming|banana|codex|search)(?:$|-)")

# Only these exact short USD triples have a verified long-context counterpart
# in the official tables above. Never reuse this list as a price feed or infer a
# multiplier for aliases, new model versions, or a changed published price.
_SHORT_USD = {
    ("claude", "claude-haiku-5-5"): (0.10, 0.01, 0.50),
    ("gemini", "gemini-3.1-pro-preview"): (2, 0.20, 12),
    ("gemini", "gemini-3.1-pro-preview-customtools"): (2, 0.20, 12),
    ("openai", "gpt-5.4"): (2.50, 0.25, 15),
    ("openai", "gpt-5.5"): (5, 0.50, 30),
    ("openai", "gpt-5.6-sol"): (5, 0.50, 30),
    ("openai", "gpt-5.6-terra"): (2, 0.20, 12),
    ("openai", "gpt-5.6-luna"): (0.20, 0.02, 1.20),
}


def standard_tier(kind, model, usd_rates):
    """Local lookup shared by the editor and ledger. No network or FX conversion."""
    short = _SHORT_USD.get((kind, model))
    if not short or tuple(usd_rates) != short:
        return None
    if kind == "claude":
        return 100_000, Decimal(5), Decimal(5)
    return (200_000 if kind == "gemini" else 272_000), Decimal(2), Decimal("1.5")


def _tier_note(kind, model, item):
    if kind == "openai" and model.startswith("gpt-6"):
        return " 单次输入超过 272,000 Token 时，整次输入和缓存读取按 2 倍、输出按 1.5 倍自动估算。"
    tier = standard_tier(kind, model, (item["input_rate"], item["cache_rate"], item["output_rate"]))
    if not tier:
        return ""
    limit, incoming, outgoing = tier
    return (f" 保留三项官方美元短档原价时，单次输入超过 {limit:,} Token，"
            f"整次输入和缓存读取按 {incoming} 倍、输出按 {outgoing} 倍自动估算。")


def _item(url, values, note):
    if None in values:
        note += " 未列出或无法确认的单价请手动核对。"
    return dict(currency="USD", input_rate=values[0], cache_rate=values[1], output_rate=values[2],
                source="官方价目", url=url, note=note)


def _tables(doc):
    """Markdown tables keyed by header, not position. Reject misaligned rows."""
    for block in re.findall(r"(?m)(?:^\|[^\n]*\|[ \t]*(?:\n|$)){3,}", doc):
        rows = [[s.strip() for s in line.strip()[1:-1].split("|")] for line in block.splitlines()]
        header = [s.casefold() for s in rows[0]]
        if (len(header) != len(set(header)) or len(header) != len(rows[1])
                or not all(re.fullmatch(r":?-+:?", s) for s in rows[1])):
            continue
        for row in rows[2:]:
            if len(row) == len(header):
                yield dict(zip(header, row))


def _dollars(cell, suffix=""):
    text = re.sub(r"<sup>[0-9]+</sup>", "", cell or "").strip()
    match = re.fullmatch(_USD + suffix, text, re.I)
    return float(match[1]) if match else None


def _openai(doc):
    # The other tabs repeat the same IDs with different service multipliers.
    for group in re.split(r"(?m)^#{1,4} ", doc):
        if not group.startswith("Standard pricing data\n"):
            continue
        for row in _tables(group):
            match = re.fullmatch(r"((?:gpt-[0-9]|o[1-9])[a-z0-9.-]{0,80})"
                                 r"(?: \(<\d+[kK] context length\))?", row.get("model", "").strip("\x60"))
            if not match or _NONCHAT.search(match[1]):
                continue
            prefix = "short context " if "short context input" in row else ""
            if prefix+"input" not in row or prefix+"output" not in row:
                continue
            prices = [_dollars(row.get(prefix+k)) for k in ("input", "cached input", "output")]
            note = "Standard 文本基础价，不含加速、批处理或缓存写入。"
            if prefix:
                note += " 适用于短上下文，超长输入另计。"
            yield match[1], _item(_OPENAI, prices, note)


def _claude(pricing, status):
    # Model status is the API catalogue. It includes dated IDs and explicitly
    # distinguishes deprecated (still callable) from retired models.
    catalogue = {}
    for row in _tables(status):
        model = row.get("api model name", "").strip("\x60")
        state = row.get("current state")
        if (re.fullmatch(r"claude-[a-z]+-\d+(?:-\d+){0,3}", model)
                and state in ("Active", "Deprecated")):
            key = re.sub(r"-20\d{6}$", "", model)
            catalogue.setdefault(key, []).append((model, state))
    section = re.search(r"(?ms)^## Model pricing\s*\n(.*?)(?=^## |\Z)", pricing)
    if not section:
        return
    for row in _tables(section[1]):
        title = row.get("model", "")
        if ("base input tokens" not in row or "output tokens" not in row
                or "retired" in title.lower()):
            continue
        name = re.fullmatch(r"(Claude [A-Za-z]+ \d+(?:\.\d+){0,2})(?: \((.*)\))?", title)
        if not name:
            continue
        condition = name[2] or ""
        short = re.fullmatch(r"for prompts up to ([0-9,]+) tokens", condition)
        if condition and not short and "limited availability" not in condition.lower():
            continue
        key = re.sub(r"[ .]", "-", name[1].lower())
        prices = [_dollars(row.get(k), r"\s*/\s*MTok") for k in
                  ("base input tokens", "cache hits and refreshes", "output tokens")]
        for model, state in catalogue.get(key, ()):
            note = "Claude API 标准文本价。缓存列仅计命中读取，不含缓存写入。"
            if "limited availability" in title.lower():
                note += " 仅限已获准的账户。"
            if short:
                note += f" 输入不超过 {short[1]} Token，长上下文另计。"
            if state == "Deprecated":
                note += " 已弃用，请核对停用日期。"
            yield model, _item(_CLAUDE, prices, note)


_MONTHS = "January February March April May June July August September October November December".split()
_DATE = r"([A-Za-z]+ [0-9]{1,2}, [0-9]{4})"


def _english_date(text):
    month, day, year = text.replace(",", "").split()
    return date(int(year), _MONTHS.index(month)+1, int(day))


def _gemini_rate(cell, today, notes):
    # Storage is billed per hour, not per million cache reads.
    cell = re.split(r"\$\d+(?:\.\d+)?\s*/\s*1,000,000 tokens per hour", cell)[0].strip()
    if not cell.startswith("$"):
        return None
    dated = re.fullmatch(_USD+r" through "+_DATE+r"\. "+_USD+r" starting "+_DATE+r"\.?", cell)
    if dated:
        try:
            change = _english_date(dated[4])
            if _english_date(dated[2])+timedelta(days=1) != change:
                return None
        except (ValueError, OverflowError):
            return None
        notes.add(f"官网分段价于 {change} 调整，按 UTC 日期选择，请核对生效时间。")
        return float(dated[1] if today < change else dated[3])
    if "prompts" in cell:
        short = re.match(_USD+r", prompts (?:<=|≤) (\d+[kK]?)\b", cell)
        if short:
            notes.add(f"输入不超过 {short[2]} Token，长上下文另计。")
            return float(short[1])
        return None
    if "Implicit caching only" in cell:
        notes.add("仅支持隐式缓存。")
        cell = cell.split("Implicit caching only")[0].strip()
    if "(" in cell:
        rates = [amount for amount, media in re.findall(_USD+r"\s*\(([^)]+)\)", cell)
                 if re.search(r"\btext\b", media, re.I)]
        return float(rates[0]) if len(rates) == 1 else None
    return _dollars(cell)


def _gemini(doc):
    today = datetime.now(UTC).date()
    for group in re.split(r"(?m)^## ", doc):
        if not group.startswith("Gemini "):
            continue
        # Read only the official ID links immediately under this model heading.
        subtitle = group.partition("\n")[2].lstrip().split("\n\n", 1)[0]
        ids = re.findall(r"\[\x60(gemini-[a-z0-9.-]{1,80})\x60\]\(/docs/models/", subtitle)
        ids = [mid for mid in ids if not _NONCHAT.search(mid)]
        standard = re.search(r"(?ms)^Standard\s*(<table\b.*?</table>)", group)
        if not ids or not standard:
            continue
        try:
            table = html.fromstring(standard[1], parser=html.HTMLParser(no_network=True))
        except (etree.ParserError, ValueError):
            continue
        rows = [[" ".join(" ".join(c.itertext()).split()) for c in row.xpath("./th|./td")]
                for row in table.xpath("./thead/tr|./tbody/tr|./tr")]
        paid = "Paid Tier, per 1M tokens in USD"
        if not rows or rows[0].count(paid) != 1 or rows[0][0] != "Feature":
            continue
        index = rows[0].index(paid)
        notes, fields = set(), {}
        for row in rows[1:]:
            if len(row) != len(rows[0]):
                continue
            label = row[0].split(" (")[0]
            if label in ("Input price", "Output price", "Context caching price"):
                if "(" in row[0] and "audio" in row[0].lower() and "text" not in row[0].lower():
                    continue
                fields[label] = _gemini_rate(row[index], today, notes) if label not in fields else None
        if "Input price" not in fields or "Output price" not in fields:
            continue
        note = "Gemini API 标准付费文本价，不含缓存存储、写入或工具费。" + "".join(sorted(notes))
        prices = [fields.get(k) for k in ("Input price", "Context caching price", "Output price")]
        for mid in ids:
            yield mid, _item(_GEMINI, prices, note)


def load(kind, fetch):
    """Return IDs and current USD prices per million tokens, leaving gaps unset."""
    def read(url):
        return fetch(url).decode("utf-8-sig").replace("\r\n", "\n")

    if kind == "openai":
        rows = _openai(read(_OPENAI))
    elif kind == "claude":
        rows = _claude(read(_CLAUDE), read(_STATUS))
    elif kind == "gemini":
        rows = _gemini(read(_GEMINI))
    else:
        raise ValueError("未支持的官方模型目录")
    result, ambiguous = {}, set()
    for model, item in rows:
        item["note"] += _tier_note(kind, model, item)
        if model in result and result[model] != item:
            ambiguous.add(model)
        result[model] = item
    return {mid:item for mid,item in result.items() if mid not in ambiguous}
