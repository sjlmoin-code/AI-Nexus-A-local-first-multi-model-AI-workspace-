"""Public, direct API text prices for Grok and mainland StepFun."""
import re

from .prices_global import _dollars, _tables


_GROK = "https://docs.grok.com/developers/pricing.md"
_STEP = "https://platform.stepfun.com/docs/zh/guides/pricing/details.md"
ALLOWED_URLS = frozenset((_GROK, _STEP))


def _section(doc, title):
    match = re.search(r"(?ms)^#{1,4} "+re.escape(title)+r"[ \t]*\n(.*?)(?=^#{1,4} |\Z)", doc)
    return match[1] if match else ""


def _grok(doc):
    # Keep the global standard tier. The long tier applies to the whole request.
    fields = ("input / 1m tokens", "cached input / 1m tokens", "output / 1m tokens")
    for row in _tables(_section(doc, "Text API Pricing")):
        model = re.fullmatch(r"(grok-\d[a-z0-9.-]{0,79})(?: \(< (\d+)k prompt tokens\))?",
                             row.get("model", "").strip("\x60"))
        if not model or not all(k in row for k in fields):
            continue
        prices = tuple(_dollars(row[k]) for k in fields)
        note = "Grok 全球标准文本价，不含区域、优先处理或工具附加费。"
        if model[1] == "grok-4.20-multi-agent-0309":
            note = "多智能体费用提醒：一次并行 4 个智能体，各自的思考和输出均计费，预留金额仅为估算。"
        if model[2]:
            note += f" 短档适用于输入少于 {model[2]}k Token 的请求，达到该值后整次按长档计费。"
        yield model[1], prices, note


def _step(doc):
    # Even the official audio section has a separate table with the same
    # three price columns. Accept only the text/multimodal section in CNY.
    section = _section(doc, "文本与多模态模型")
    if not re.search(r"单位[：:]\s*元[／/]\s*百万\s*tokens\b", section, re.I):
        return
    fields = ("输入价格（缓存未命中）", "输入价格（缓存命中）", "输出价格")
    for row in _tables(section):
        model = row.get("model id", "").strip("\x60")
        if (not re.fullmatch(r"step-[0-9][a-z0-9.-]{0,79}", model)
                or re.search(r"-(?:audio|tts|image|video|realtime|asr)(?:-|$)", model)
                or not all(k in row for k in fields)):
            continue
        prices = tuple(_dollars("$"+row[k]) for k in fields)
        note = "阶跃星辰中国站 API 按量计费，单位为人民币元／百万 Token。"
        if model == "step-5-preview":
            note += " 部分早期用户享有缓存命中优惠，请按账号实际单价调整。"
        yield model, prices, note


def load(kind, fetch):
    if kind == "xai":
        url, currency, parse = _GROK, "USD", _grok
    elif kind == "stepfun":
        url, currency, parse = _STEP, "CNY", _step
    else:
        raise ValueError("未支持的官方模型目录")
    doc = fetch(url).decode("utf-8-sig").replace("\r\n", "\n")
    prices, ambiguous = {}, set()
    for mid, (in_rate, hit_rate, out_rate), note in parse(doc):
        if not in_rate or not out_rate:
            continue
        row = dict(currency=currency, source="官方价目", url=url, note=note,
                   input_rate=in_rate, cache_rate=hit_rate, output_rate=out_rate)
        if mid in prices and prices[mid] != row:
            ambiguous.add(mid)
        prices[mid] = row
    return {mid:row for mid,row in prices.items() if mid not in ambiguous}
