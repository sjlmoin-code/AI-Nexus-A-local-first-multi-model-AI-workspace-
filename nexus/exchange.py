"""Daily reference rates for the local model-price editor.

https://www.exchangerate-api.com/docs/free (credit the service in the editor)
https://frankfurter.dev/ (v2 blended reference rates)

Both requests fetch a fixed CNY table. No user selection, model, key, budget,
project, browser headers or server credentials are sent to the upstreams.
"""
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from email.utils import parsedate_to_datetime
import json
import math
import threading
from time import monotonic, time

import httpx

from . import providers


_OPEN = "https://open.er-api.com/v6/latest/CNY"
_FRANKFURTER = "https://api.frankfurter.dev/v2/rates?base=CNY"
_MAX_BYTES = 65536
_CACHE_SECONDS = 3600
_RETRY_SECONDS = 60
_LOCK = threading.Lock()


@dataclass
class _Table:
    # code -> (CNY per unit, provider's observation date, hard UTC expiry)
    rates: dict = field(default_factory=dict)
    fetched: float = -math.inf
    refreshed: float = -math.inf
    retry_at: float = -math.inf


_tables = {}


class _Limited(Exception):
    pass


def _retry_after(header, minimum):
    try:
        text = (header or "").strip()
        if text.isdecimal():
            if len(text) > 9:
                return minimum
            delay = int(text)
        else:
            delay = parsedate_to_datetime(text).timestamp() - time()
        return max(minimum, delay)
    except (ValueError, TypeError, OverflowError, OSError):
        return minimum


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj


def _fetch(url):
    deadline = monotonic() + 6
    headers = {"Accept":"application/json", "Accept-Encoding":"identity"}
    with httpx.stream("GET", url, headers=headers, trust_env=False,
                      follow_redirects=False, timeout=4) as response:
        if response.status_code in (429, 503):
            minimum = 1200 if response.status_code == 429 else _RETRY_SECONDS
            raise _Limited(_retry_after(response.headers.get("retry-after"), minimum))
        if (response.status_code != 200 or
                response.headers.get("content-encoding", "identity").lower() != "identity" or
                response.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json"):
            raise ValueError
        body = bytearray()
        for chunk in response.iter_bytes():
            if monotonic() >= deadline or len(body) + len(chunk) > _MAX_BYTES:
                raise ValueError
            body.extend(chunk)
    return json.loads(body.decode("utf-8"), object_pairs_hook=_unique)


def _inverse(value):
    # Providers report foreign units per CNY. Retain precision for JPY and KRW.
    if type(value) not in (float, int) or not 0.000001 <= value <= 1_000_000:
        return None
    return round(1 / value, 12)


def _daily(data, now):
    if not isinstance(data, dict) or data.get("result") != "success" or data.get("base_code") != "CNY":
        raise ValueError
    published, expires = data.get("time_last_update_unix"), data.get("time_next_update_unix")
    values = data.get("rates")
    if (type(published) is not int or type(expires) is not int or
            not published <= now < expires <= published + 36 * 3600 or
            not isinstance(values, dict) or type(values.get("CNY")) not in (float, int) or values["CNY"] != 1):
        raise ValueError
    day = datetime.fromtimestamp(published, UTC).date().isoformat()
    return {code:(rate, day, expires) for code in providers.CURRENCIES
            if code != "CNY" and (rate := _inverse(values.get(code))) is not None}


def _reference(data, now):
    if not isinstance(data, list):
        raise ValueError
    today = datetime.fromtimestamp(now, UTC).date()
    rates, seen = {}, set()
    for row in data:
        if not isinstance(row, dict) or row.get("base") != "CNY":
            continue
        code = row.get("quote")
        if not isinstance(code, str) or code not in providers.CURRENCIES or code == "CNY":
            continue
        if code in seen:
            rates.pop(code, None)
            continue
        seen.add(code)
        try:
            day = date.fromisoformat(row.get("date"))
        except (TypeError, ValueError):
            continue
        # Weekend/holiday quotes carry their original date. Expire after four
        # calendar days, even if this process cached the table only moments ago.
        rate = _inverse(row.get("rate"))
        if day.isoformat() == row["date"] and 0 <= (today-day).days <= 4 and rate is not None:
            expires = datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp() + 5 * 86400
            rates[code] = (rate, day.isoformat(), expires)
    return rates


def _read(url, parse, currency, refresh, started):
    table = _tables.setdefault(url, _Table())
    tick = monotonic()
    if tick < table.retry_at:
        return None
    row = table.rates.get(currency)
    if row and time() < row[2] and tick - table.fetched < _CACHE_SECONDS:
        # A manual refresh can bypass a warm automatic cache. Coalesce races and
        # rapid repeated clicks instead of polling a daily source on every click.
        if not refresh or table.fetched > started or tick - table.refreshed < _RETRY_SECONDS:
            return row
    elif not row and tick - table.fetched < _RETRY_SECONDS:
        return None
    table.rates.clear()
    try:
        data = _fetch(url)
        table.rates = parse(data, time())
    except _Limited as error:
        table.retry_at = monotonic() + error.args[0]
        return None
    except (httpx.HTTPError, OSError, ValueError, OverflowError, RecursionError):
        table.retry_at = monotonic() + _RETRY_SECONDS
        return None
    table.fetched = monotonic()
    if refresh:
        table.refreshed = table.fetched
    return table.rates.get(currency)


def lookup(currency, refresh=False):
    """Return a single editable CNY conversion and its actual source date."""
    if not isinstance(currency, str) or currency not in providers.CURRENCIES:
        raise ValueError("请选择支持的报价币种")
    if currency == "CNY":
        raise ValueError("人民币汇率固定为 1，无需联网查询")
    if not isinstance(refresh, bool):
        raise ValueError("刷新参数无效")
    started = monotonic()
    if not _LOCK.acquire(timeout=12):
        raise ValueError("汇率查询繁忙，请稍后重试或手动填写")
    try:
        for name, url, parse in (("ExchangeRate-API", _OPEN, _daily),
                                 ("Frankfurter", _FRANKFURTER, _reference)):
            row = _read(url, parse, currency, refresh, started)
            if row:
                return dict(currency=currency, fx_rate=row[0], date=row[1], source=name)
    finally:
        _LOCK.release()
    raise ValueError("暂时无法取得有效的参考汇率，请手动填写或稍后重试")
