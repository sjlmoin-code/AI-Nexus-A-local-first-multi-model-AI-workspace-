"""Beijing Model Studio on-demand text pricing, CNY per million tokens.

Only download fixed Aliyun documentation. The caller supplies the bounded
HTTPS reader. Neither model identifiers nor links in the DOM become URLs.
"""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import re

from lxml import html


_BASE = "https://help.aliyun.com/zh/model-studio/"
PRICING = _BASE + "model-pricing"
CACHE = _BASE + "context-cache"
ROUTING = _BASE + "model-routing"
DETAILS = {mid: _BASE + slug for mid, slug in {
    "qwen3.8-flash": "qwen3-8-flash",
    "qwen3.8-max": "qwen3-8-max",
    "qwen3.8-2.4t-a95b": "qwen3-8-2-4t-a95b",
    "qwen4-35b-a3b": "qwen4-35b-a3b",
    "deepseek-v4-pro": "deepseek-v4-pro",
}.items()}
ALLOWED_URLS = frozenset((PRICING, CACHE, ROUTING, *DETAILS.values()))
_REGION = "华北2（北京）"
_LIMIT = 321_024  # 320,000 UTF-8 bytes plus message framing.
_ID = re.compile(r"[A-Za-z][A-Za-z0-9._/-]{0,159}")
_NUMBER = r"\d{1,7}(?:\.\d{1,12})?"
_AMOUNT = re.compile(rf"(?:原价)?({_NUMBER})元(?:（限时{_NUMBER}折）)?")


def _text(node):
    return "".join(node.text_content().split())


def _document(raw):
    return html.fromstring(raw, parser=html.HTMLParser(encoding="utf-8", no_network=True))


def _sections(doc, tag):
    """Region labels are headings, including inside the page's tab panels."""
    topic = group = region = ""
    for el in doc.iter("h2", "h3", "h4", tag):
        if el.tag == "h2":
            topic, group, region = _text(el), "", ""
        elif el.tag == "h3":
            group, region = _text(el), ""
        elif el.tag == "h4":
            region = _text(el)
        else:
            yield topic, group, region, el


def _chat(topic, group):
    if topic == "文本生成-千问":
        # Omni/realtime, audio, OCR, MT and deep research use other protocols
        # or require non-text inputs. This client uses streaming Chat Completions.
        return group in {"千问Max", "千问Plus", "千问Flash", "千问Long", "千问VL", "千问Coder"}
    if topic == "文本生成-千问-开源版":
        return bool(re.fullmatch(r"Qwen\d+(?:\.\d+)?", group))
    return topic == "文本生成-第三方模型" or (topic == "行业模型" and group == "角色扮演")


def _grid(rows):
    """Expand row/column spans. Bound malformed spans before allocation."""
    carried = {}
    for tr in rows:
        row = {i: cell for i, (left, cell) in carried.items()}
        carried = {i: (left - 1, cell) for i, (left, cell) in carried.items() if left > 1}
        pos = 0
        for cell in tr.xpath("./th|./td"):
            while pos in row:
                pos += 1
            across, down = int(cell.get("colspan", "1")), int(cell.get("rowspan", "1"))
            if across < 1 or pos + across > 32 or not 1 <= down <= 1000:
                raise ValueError("百炼价目表结构异常")
            for i in range(pos, pos + across):
                if i in row:
                    raise ValueError("百炼价目表列重叠")
                row[i] = cell
                if down > 1:
                    carried[i] = (down - 1, cell)
            pos += across
        if row and max(row) + 1 != len(row):
            raise ValueError("百炼价目表缺少列")
        yield [row[i] for i in range(len(row))]
    # The official MiniMax table leaves a trailing rowspan in the free-quota
    # column. A dangling *model* span, however, can mean a missing price tier.
    if 0 in carried:
        raise ValueError("百炼价目表不完整")


def _count(value):
    m = re.fullmatch(r"(\d+)([KM]?)", value.upper())
    if not m:
        raise ValueError("未知输入区间")
    return int(m[1]) * {"": 1, "K": 1000, "M": 1_000_000}[m[2]]


def _price(text):
    match = _AMOUNT.fullmatch(text)
    if match:
        return Decimal(match[1]), ""
    peak = re.fullmatch(rf"忙时({_NUMBER})元闲时({_NUMBER})元", text)
    if peak:
        return max(Decimal(peak[1]), Decimal(peak[2])), "取忙时原价"
    split = re.fullmatch(rf"输入不超过(\d+[kKmM])Token：({_NUMBER})元输入超过\1Token：({_NUMBER})元", text)
    if split:
        if _LIMIT <= _count(split[1]):
            return Decimal(split[2]), "阶梯取输入≤" + split[1].upper()
        return max(Decimal(split[2]), Decimal(split[3])), "阶梯取可达高价"
    raise ValueError("未知百炼单价")


def _tariff(headers, row):
    notes = []
    for i, name in enumerate(headers):
        if name == "服务部署范围" and row[i] != "中国内地":
            return None
        if name.startswith(("单次请求的输入Token", "输入Token")) and row[i] not in {"无阶梯计价", "不区分阶梯"}:
            interval = re.fullmatch(r"(\d+[KM]?)<Token≤(\d+[KM]?)", row[i], re.I)
            if not interval or _count(interval[1]) >= _count(interval[2]):
                raise ValueError("未知阶梯")
            if _count(interval[1]) >= _LIMIT:
                return None
            if _count(interval[1]):
                notes.append("阶梯取可达高档 " + row[i].replace("<Token≤", "–"))
    incoming = row[headers.index("输入单价（每百万Token）")]
    cache = None
    if "缓存命中输入：" in incoming:
        incoming, hit = incoming.split("缓存命中输入：")
        cache = _price(hit)[0]
    if "缓存命中输入单价（每百万Token）" in headers:
        cache = _price(row[headers.index("缓存命中输入单价（每百万Token）")])[0]
    price, note = _price(incoming)
    if note:
        notes.append(note)
    outputs = [_price(row[i])[0] for i, name in enumerate(headers) if name.startswith("输出单价（每百万Token）")]
    if len(set(outputs)) > 1:
        notes.append("输出取思考与非思考较高价")
    if min(price, *outputs) <= 0:
        raise ValueError("百炼费率必须为正")
    return price, max(outputs), cache, notes


def _catalog(doc):
    result, invalid = {}, set()
    for topic, group, region, table in _sections(doc, "table"):
        if region != _REGION or not _chat(topic, group):
            continue
        header = next(_grid(table.xpath("thead/tr")), [])
        names = [_text(x) for x in header]
        if (not names or not names[0].startswith("模型ID") or "输入单价（每百万Token）" not in names
                or not any(x.startswith("输出单价（每百万Token）") for x in names)
                or any("Batch" in x for x in names)):
            continue
        for cells in _grid(table.xpath("tbody/tr")):
            if not cells:
                continue
            mid = _text(next(iter(cells[0].xpath("./p|./code")), cells[0]))
            if not _ID.fullmatch(mid) or "ocr" in mid.lower() or "已下线" in _text(cells[0]):
                continue
            try:
                if len(names) != len(cells):
                    raise ValueError("列数不匹配")
                entry = _tariff(names, [_text(x) for x in cells])
            except ValueError:
                # Never retain the cheapest tier when a higher tier is unreadable.
                invalid.add(mid)
                continue
            if entry is None:
                continue
            if mid in result:
                old = result[mid]
                if entry[:2] < old[:2] and entry[1] <= old[1]:
                    continue
                if entry[0] < old[0] or entry[1] < old[1]:
                    invalid.add(mid)
                    continue
            result[mid] = entry
    return {mid: row for mid, row in result.items() if mid not in invalid}


def _ratios(doc):
    """Only implicit cache hits, exact IDs in the Beijing support list."""
    supported, alibaba, rules = set(), set(), []
    for topic, group, region, item in _sections(doc, "li"):
        if topic != "隐式缓存":
            continue
        text = _text(item)
        if group == "支持的模型" and region == _REGION and not item.xpath("./ul"):
            vendor, _, values = text.partition("：")
            ids = set(_ID.findall(values))
            supported.update(ids)
            if "阿里云百炼部署" in vendor:
                alibaba.update(ids)
            alibaba.update(mid for mid in ids if mid.startswith("qwen"))
        elif group == "如何计费":
            rules.append(text)
    ratios, defaults = {}, {}
    for text in rules:
        title, _, body = text.partition("：")
        direct = re.match(rf"cached_token单价为input_token单价的({_NUMBER})%", body)
        if direct:
            ids = set(_ID.findall(title))
            if title.startswith("阿里云百炼部署的模型"):
                defaults = {mid: Decimal(direct[1]) for mid in alibaba - ids}
                continue
            for mid in ids & supported:
                ratios[mid] = Decimal(direct[1])
            continue
        # Partner deployments specify independent percentages. Where regions
        # differ, use only the explicit 'other regions' clause covering Beijing.
        for part in re.split(r"[；。，]", body.replace("，在其他", "在其他").replace("，在全球", "在全球")):
            ids = set(_ID.findall(part)) & supported
            rule = re.search(rf"(?:其他情况下|其他地域)为({_NUMBER})%$", part)
            if not rule and "在" not in part:
                rule = re.search(rf"为({_NUMBER})%$", part)
            if rule:
                for mid in ids:
                    ratios[mid] = Decimal(rule[1])
    return {mid: pct for mid, pct in (defaults | ratios).items() if 0 < pct <= 100}


def _detail(doc, row):
    for region_title, _, region, table in _sections(doc, "table"):
        if region_title != "模型价格" or region != _REGION:
            continue
        if [_text(x) for x in table.xpath("thead/tr/th")] != ["计费项", "价格（元）", "单位"]:
            continue
        data = {}
        for tr in table.xpath("tbody/tr"):
            fields = [_text(x) for x in tr.xpath("td")]
            if len(fields) == 3 and fields[2].lower() in {"每百万tokens", "每百万token"}:
                if re.fullmatch(_NUMBER, fields[1]):
                    data[fields[0]] = Decimal(fields[1])
        if (data.get("输入"), data.get("输出")) == row[:2]:
            return data.get("输入（缓存命中）")


def _routing(doc, catalog):
    # The router table bills at the selected model's actual rate. Match both
    # ordinary columns before using a cache fee, never substitute a different ID.
    text = _text(doc).lower()
    if "元/百万tokens" not in text or "按实际使用模型单价计费" not in text:
        return {}
    found = {}
    for table in doc.xpath("//table"):
        if [_text(x) for x in table.xpath("thead/tr/th")] != ["备选模型", "输入", "缓存输入", "输出"]:
            continue
        for tr in table.xpath("tbody/tr"):
            cells = [_text(x) for x in tr.xpath("td")]
            if len(cells) != 4 or cells[0] not in catalog or not all(_AMOUNT.fullmatch(x) for x in cells[1:]):
                continue
            rate, cache, output = (_price(x)[0] for x in cells[1:])
            if (rate, output) == catalog[cells[0]][:2]:
                found.setdefault(cells[0], cache)
    return found


def _optional(fetch, url, parse, *args):
    try:
        return parse(_document(fetch(url)), *args)
    except Exception:
        # An unavailable supplementary page must not discard the primary quote.
        return None


def load(kind, fetch):
    if kind != "qwen":
        raise ValueError("仅支持阿里云百炼")
    with ThreadPoolExecutor(max_workers=4) as pool:
        cache = pool.submit(_optional, fetch, CACHE, _ratios)
        catalog = _catalog(_document(fetch(PRICING)))
        if not catalog:
            raise ValueError("未找到百炼北京地域的可用对话价目")
        routing = pool.submit(_optional, fetch, ROUTING, _routing, catalog)
        special = {mid: pool.submit(_optional, fetch, url, _detail, catalog[mid])
                   for mid, url in DETAILS.items() if mid in catalog}
        ratios, routed = cache.result() or {}, routing.result() or {}
    rows = {}
    for mid, (price, output, hit, notes) in catalog.items():
        if hit is None and mid in special:
            hit = special[mid].result()
            if hit is not None:
                notes.append("缓存取北京模型详情")
        if hit is None and mid in ratios:
            hit = price * ratios[mid] / 100
            notes.append(f"隐式缓存按输入价的{ratios[mid]}%")
        if hit is None and mid in routed:
            hit = routed[mid]
            notes.append("缓存取百炼路由同价目录")
        rows[mid] = dict(currency="CNY", input_rate=float(price), output_rate=float(output),
                         cache_rate=float(hit) if hit is not None and 0 < hit <= price else None,
                         source="官方价目", url=PRICING, note=" · ".join(["北京按量原价", *notes]))
    return rows
