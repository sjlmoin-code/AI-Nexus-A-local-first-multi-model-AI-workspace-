"""CNY chat prices per million tokens from fixed, public vendor documents."""
from collections import defaultdict
import re
from unicodedata import normalize
from urllib.parse import unquote

from lxml import etree, html


URLS = {
    "deepseek": "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/",
    "zhipu": "https://docs.bigmodel.cn/cn/guide/start/pricing",
    "minimax": "https://platform.minimax.cn/docs/pricing/overview",
    "kimi": "https://www.kimi.com/resources/model-api",
}
ZHIPU_API = ("https://docs.bigmodel.cn/api-reference/%E6%A8%A1%E5%9E%8B-api/"
             "%E5%AF%B9%E8%AF%9D%E8%A1%A5%E5%85%A8")
ALLOWED_URLS = frozenset((*URLS.values(), ZHIPU_API))


def _document(raw):
    # No navigation, JavaScript, external resources or URLs from page content.
    if not isinstance(raw, bytes) or not 0 < len(raw) <= 4_000_000:
        raise ValueError("价目文档为空或过大")
    parser = html.HTMLParser(encoding="utf-8", no_network=True)
    try:
        page = html.fromstring(raw, parser=parser)
    except etree.LxmlError:
        raise ValueError("未能读取官方价目文档") from None
    # Ignore footnotes and crossed-out original prices, preserving any tail.
    etree.strip_elements(page, "script", "style", "template", "noscript", "sup", "del", "s",
                         with_tail=False)
    return page


def _text(node):
    return re.sub(r"[\s\u200b]+", "", normalize("NFKC", node.text_content()))


def _amount(text, *, prefix="", suffix=""):
    if text == "免费" and not prefix and not suffix:
        return 0
    match = re.fullmatch(prefix + r"([0-9]{1,7}(?:\.[0-9]{1,12})?)" + suffix, text)
    if match and float(match[1]) <= 1_000_000:
        return float(match[1])
    return None


def _tables(page):
    for table in page.xpath("//table"):
        if table.xpath("ancestor::table"):
            continue
        rows = [row.xpath("./th|./td") for row in table.xpath("./tr|./thead/tr|./tbody/tr")]
        if len(rows) < 2 or not rows[0]:
            continue
        header = [_text(cell).lower() for cell in rows[0]]
        if header[0] in ("模型", "模型名称"):
            yield table, header, rows[1:]


def _quote(kind, prices, note=""):
    # If a tier is unreadable do not silently use the cheapest known tier.
    values = [max(column) if None not in column else None for column in zip(*prices)]
    incoming, cache, outgoing = values or [None] * 3
    if None in (incoming, outgoing):
        note += "官网未列完整单价或格式已变，请核对后手填。"
    elif not incoming and not outgoing:
        note += "官网标注免费，请确认账号可用范围。"
    if cache is None and incoming is not None:
        note += "未列可用的缓存读取价格。"
    return dict(currency="CNY", input_rate=incoming, cache_rate=cache, output_rate=outgoing,
                source="官方价目", url=URLS[kind], note=note)


def _deepseek(page):
    # Here the IDs run horizontally. In the peak row, the first two
    # descriptor cells are usually omitted due to HTML rowspans.
    fields = {"百万tokens输入(缓存未命中)": 0, "百万tokens输入(缓存命中)": 1, "百万tokens输出": 2}
    for _, header, rows in _tables(page):
        ids = header[1:]
        if not any(mid.startswith("deepseek-") for mid in ids):
            continue
        prices = [[None] * 3 for _ in ids]
        pending = None
        peak = False
        for row in rows:
            cells = [_text(cell).lower() for cell in row]
            label = next((x for x in cells if x in fields), None)
            if "空闲时段" in cells:
                pending = label
                peak = True
                continue
            if "高峰时段" in cells:
                label = label or pending
                start = cells.index("高峰时段") + 1
                peak = True
            elif label:
                start = cells.index(label) + 1
            else:
                pending = None
                continue
            pending = None
            if label and len(cells) - start == len(ids):
                for target, value in zip(prices, cells[start:]):
                    target[fields[label]] = _amount(value, suffix="元")
        note = "取北京时间高峰时段价，空闲时段费用可能更低。" if peak else ""
        return {mid: _quote("deepseek", [rates], note) for mid, rates in zip(ids, prices)
                if re.fullmatch(r"deepseek-[a-z0-9][a-z0-9.-]{0,63}", mid)
                and mid not in ("deepseek-chat", "deepseek-reasoner", "deepseek-v4-flash",
                                "deepseek-v4-flash-vision-exp")
                and not re.search(r"-(?:audio|tts|asr|ocr|image|video|embed|search)", mid)}
    return {}


def _columns(header, names):
    # Map by exact labels. Cache storage / writes are not cache reads.
    return [header.index(name) if header.count(name) == 1 else None for name in names]


def _prices(row, header, columns, prefix=""):
    if len(row) != len(header):
        return (None,) * 3
    return tuple(_amount(_text(row[index]), prefix=prefix) if index is not None else None
                 for index in columns)


def _zhipu(page, api):
    # The pricing page also lists historical and specialised models. The
    # Chat Completions model enum determines the exact IDs for this gateway.
    active = dict.fromkeys(mid for node in api.xpath("//code")
                           if re.fullmatch(r"glm-[0-9][a-z0-9.-]{0,63}", mid := _text(node))
                           and not re.search(r"-(?:audio|tts|asr|ocr|image|video|voice|embed)", mid))
    groups = defaultdict(list)
    names = ("输入单价(元/百万tokens)", "缓存命中(元/百万tokens)", "输出单价(元/百万tokens)")
    for _, header, rows in _tables(page):
        columns = _columns(header, names)
        if not any(index is not None for index in columns):
            continue
        for row in rows:
            if row and (mid := _text(row[0]).lower()) in active:
                groups[mid].append(_prices(row, header, columns))
    result = {}
    for mid in active:
        prices = groups[mid]
        note = "按输入或输出长度分档，各项取普通按量最高价。" if len(prices) > 1 else ""
        result[mid] = _quote("zhipu", prices, note)
        if not prices:
            result[mid]["url"] = ZHIPU_API
    return result


def _minimax(page):
    groups = defaultdict(list)
    names = ("输入价格元/百万tokens", "缓存读取元/百万tokens", "输出价格元/百万tokens")
    for table, header, rows in _tables(page):
        columns = _columns(header, names)
        if not any(index is not None for index in columns):
            continue
        panels = table.xpath("ancestor::*[@role='tabpanel']")
        if panels and "标准" not in unquote(panels[-1].get("id", "")):
            continue
        for row in rows:
            if not row:
                continue
            cell = _text(row[0])
            strong = row[0].xpath("./strong")
            mid = _text(strong[0]) if strong else cell.split("(")[0]
            # MiniMax-Internal-Model requires Responses, not Chat Completions.
            if not re.fullmatch(r"MiniMax-M[0-9][a-zA-Z0-9.-]{0,63}|DeepSeek-Flash", mid):
                continue
            if any(word in cell for word in ("已下线", "优先", "订阅", "空闲")):
                continue
            if mid == "DeepSeek-Flash" and "高峰" not in cell:
                continue
            groups[mid].append(_prices(row, header, columns))
    result = {}
    for mid, prices in groups.items():
        if mid == "DeepSeek-Flash":
            note = "通过 MiniMax 调用的第三方模型，取高峰时段价。"
        elif len(prices) > 1:
            note = "标准服务按输入长度分档，取最高档现价，不含优先服务。"
        else:
            note = ""
        result[mid] = _quote("minimax", prices, note)
    return result


def _kimi(page):
    models = defaultdict(list)
    names = ("未缓存输入", "缓存命中", "输出")
    cny = any("每百万token" in (text := _text(p).lower()) and "人民币" in text
              for p in page.xpath("//p"))
    for _, header, rows in _tables(page):
        if "未缓存输入" not in header and "推荐工作负载" not in header:
            continue
        columns = _columns(header, names)
        for row in rows:
            if not row or not re.fullmatch(r"kimi-k[0-9][a-z0-9.-]{0,63}", mid := _text(row[0])):
                continue
            prices = models[mid]
            if cny and "未缓存输入" in header:
                prices.append(_prices(row, header, columns, prefix="¥"))
    return {mid: _quote("kimi", prices, "国内标准按量价，缓存命中与写入分别计费。")
            for mid, prices in models.items()}


def load(kind, fetch):
    """Fetch only reviewed URLs. Missing amounts stay None for the editor."""
    if kind not in URLS:
        raise ValueError("不支持该厂商的价目页")
    page = _document(fetch(URLS[kind]))
    if kind == "zhipu":
        result = _zhipu(page, _document(fetch(ZHIPU_API)))
    else:
        result = {"deepseek": _deepseek, "minimax": _minimax, "kimi": _kimi}[kind](page)
    if not result:
        raise ValueError("官方文档未找到适用的对话型号")
    return result
