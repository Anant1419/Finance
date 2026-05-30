"""
Finance dashboard backend.

A small Flask app that proxies Yahoo Finance (via the `yfinance` library) and
serves a single-page dashboard with price and analytics charts.

Endpoints
---------
GET /                      -> the dashboard page
GET /api/quote?symbols=... -> latest price + day change for one or more symbols
GET /api/history?symbol=&range=&interval=  -> OHLCV candles for a symbol
GET /api/search?q=...      -> Yahoo symbol search (autocomplete)
"""

from __future__ import annotations

import datetime as dt
import threading
import time
from functools import lru_cache

import requests
import yfinance as yf
from flask import Flask, jsonify, render_template, request
from flask_cors import CORS
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

app = Flask(__name__)
CORS(app)


# ---------------------------------------------------------------------------
# A shared requests session with retry/backoff. Yahoo's endpoints rate-limit
# aggressively (esp. from cloud/datacenter IPs), so we retry transient 429/5xx.
# ---------------------------------------------------------------------------
def _build_session() -> requests.Session:
    session = requests.Session()
    retry = Retry(
        total=3,
        backoff_factor=0.6,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=("GET",),
        respect_retry_after_header=True,
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update({"User-Agent": "Mozilla/5.0"})
    return session


SESSION = _build_session()


# ---------------------------------------------------------------------------
# Tiny thread-safe TTL cache. Caching responses cuts the number of calls we
# make to Yahoo, which keeps us under rate limits and speeds up the dashboard.
# ---------------------------------------------------------------------------
class TTLCache:
    def __init__(self, ttl: float):
        self.ttl = ttl
        self._store: dict[str, tuple[float, object]] = {}
        self._lock = threading.Lock()

    def get(self, key: str):
        with self._lock:
            hit = self._store.get(key)
            if hit and (time.time() - hit[0]) < self.ttl:
                return hit[1]
        return None

    def set(self, key: str, value) -> None:
        with self._lock:
            self._store[key] = (time.time(), value)


QUOTE_CACHE = TTLCache(ttl=20)      # quotes refresh ~every 20s
HISTORY_CACHE = TTLCache(ttl=60)    # candles are fine for ~1min

# ---------------------------------------------------------------------------
# Range presets -> (yfinance period, interval). Tuned so each view returns a
# sensible number of points for the chosen horizon.
# ---------------------------------------------------------------------------
RANGE_PRESETS: dict[str, tuple[str, str]] = {
    "1D": ("1d", "5m"),
    "5D": ("5d", "15m"),
    "1M": ("1mo", "1d"),
    "6M": ("6mo", "1d"),
    "YTD": ("ytd", "1d"),
    "1Y": ("1y", "1d"),
    "5Y": ("5y", "1wk"),
    "MAX": ("max", "1mo"),
}


def _to_epoch(index_value) -> int:
    """Convert a pandas Timestamp to a UTC epoch in seconds."""
    ts = index_value.to_pydatetime()
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=dt.timezone.utc)
    return int(ts.timestamp())


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/healthz")
def healthz():
    """Liveness probe for Docker / orchestrators."""
    return jsonify({"status": "ok"})


@app.route("/api/history")
def history():
    symbol = (request.args.get("symbol") or "").strip()
    rng = (request.args.get("range") or "1M").upper()
    if not symbol:
        return jsonify({"error": "symbol is required"}), 400

    period, interval = RANGE_PRESETS.get(rng, RANGE_PRESETS["1M"])
    # Allow the caller to override the interval if they want finer/coarser data.
    interval = request.args.get("interval", interval)

    cache_key = f"{symbol}|{period}|{interval}"
    cached = HISTORY_CACHE.get(cache_key)
    if cached is not None:
        return jsonify(cached)

    try:
        ticker = yf.Ticker(symbol, session=SESSION)
        df = ticker.history(period=period, interval=interval, auto_adjust=False)
    except Exception as exc:  # network / parsing errors from yfinance
        return jsonify({"error": f"failed to fetch data: {exc}"}), 502

    if df is None or df.empty:
        return jsonify({"error": f"no data for '{symbol}'"}), 404

    candles, volume, closes = [], [], []
    for idx, row in df.iterrows():
        t = _to_epoch(idx)
        o, h, l, c = (
            float(row["Open"]),
            float(row["High"]),
            float(row["Low"]),
            float(row["Close"]),
        )
        # yfinance occasionally returns NaN rows on the leading/trailing edge.
        if any(v != v for v in (o, h, l, c)):  # NaN check
            continue
        candles.append({"time": t, "open": o, "high": h, "low": l, "close": c})
        vol = row.get("Volume", 0)
        vol = float(vol) if vol == vol else 0.0
        volume.append(
            {
                "time": t,
                "value": vol,
                "color": "rgba(38,166,154,0.5)" if c >= o else "rgba(239,83,80,0.5)",
            }
        )
        closes.append({"time": t, "value": c})

    currency = "USD"
    try:
        currency = ticker.fast_info.get("currency") or "USD"
    except Exception:
        pass

    payload = {
        "symbol": symbol,
        "range": rng,
        "interval": interval,
        "currency": currency,
        "candles": candles,
        "volume": volume,
        "closes": closes,
    }
    HISTORY_CACHE.set(cache_key, payload)
    return jsonify(payload)


def _quote_for(symbol: str) -> dict:
    """Build a lightweight quote (price + day change) for a single symbol."""
    cached = QUOTE_CACHE.get(symbol)
    if cached is not None:
        return cached

    ticker = yf.Ticker(symbol, session=SESSION)
    last = prev = None
    currency = "USD"
    name = symbol

    try:
        fi = ticker.fast_info
        last = fi.get("last_price")
        prev = fi.get("previous_close")
        currency = fi.get("currency") or "USD"
    except Exception:
        pass

    # Fall back to recent daily history if fast_info was unavailable.
    if last is None or prev is None:
        try:
            df = ticker.history(period="5d", interval="1d")
            if not df.empty:
                last = float(df["Close"].iloc[-1])
                prev = float(df["Close"].iloc[-2]) if len(df) > 1 else last
        except Exception:
            pass

    if last is None:
        return {"symbol": symbol, "error": "no data"}

    prev = prev if prev else last
    change = last - prev
    change_pct = (change / prev * 100) if prev else 0.0

    result = {
        "symbol": symbol,
        "name": name,
        "price": round(float(last), 6),
        "previousClose": round(float(prev), 6),
        "change": round(float(change), 6),
        "changePercent": round(float(change_pct), 3),
        "currency": currency,
    }
    QUOTE_CACHE.set(symbol, result)
    return result


@app.route("/api/quote")
def quote():
    raw = request.args.get("symbols") or request.args.get("symbol") or ""
    symbols = [s.strip() for s in raw.split(",") if s.strip()]
    if not symbols:
        return jsonify({"error": "symbols is required"}), 400
    return jsonify({"quotes": [_quote_for(s) for s in symbols]})


@lru_cache(maxsize=256)
def _search_cached(q: str) -> tuple:
    url = "https://query2.finance.yahoo.com/v1/finance/search"
    resp = SESSION.get(
        url, params={"q": q, "quotesCount": 10, "newsCount": 0}, timeout=8
    )
    resp.raise_for_status()
    quotes = resp.json().get("quotes", [])
    results = [
        {
            "symbol": item.get("symbol"),
            "name": item.get("shortname") or item.get("longname") or item.get("symbol"),
            "type": item.get("quoteType"),
            "exchange": item.get("exchange"),
        }
        for item in quotes
        if item.get("symbol")
    ]
    return tuple(tuple(sorted(r.items())) for r in results)


@app.route("/api/search")
def search():
    q = (request.args.get("q") or "").strip()
    if not q:
        return jsonify({"results": []})
    try:
        cached = _search_cached(q)
        results = [dict(r) for r in cached]
    except Exception as exc:
        return jsonify({"error": str(exc), "results": []}), 502
    return jsonify({"results": results})


if __name__ == "__main__":
    import os

    port = int(os.environ.get("PORT", 5050))
    app.run(host="127.0.0.1", port=port, debug=True)
