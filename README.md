# FinanceDash

A real-time financial charts dashboard for **cryptocurrencies**, **fiat (FX) pairs**, and **indexes & funds** (S&P 500, Nasdaq, Vanguard, …), backed by Yahoo Finance.

![dashboard](https://img.shields.io/badge/stack-Flask%20%2B%20Lightweight%20Charts-4c7dff)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Anant1419/Finance)

## Features

- **Live quotes** — price + day change for a watchlist of crypto / FX / index assets, auto-refreshed every 30s.
- **Price timeline** — candlestick chart with volume and SMA 20/50 overlays (TradingView Lightweight Charts).
- **Analytics** — daily-return bar chart, return distribution histogram, and a stats panel (period change, high/low, volatility, max drawdown, best/worst step).
- **Range presets** — 1D · 5D · 1M · 6M · YTD · 1Y · 5Y · MAX.
- **Symbol search** — autocomplete over Yahoo's universe; click any result to load it.

## Stack

| Layer    | Tech |
|----------|------|
| Backend  | Flask + [`yfinance`](https://pypi.org/project/yfinance/) (Yahoo Finance proxy) |
| Charts   | [Lightweight Charts](https://www.tradingview.com/lightweight-charts/) (price) + [Chart.js](https://www.chartjs.org/) (analytics) |
| Frontend | Vanilla JS / HTML / CSS (no build step) |

## Run it (local dev)

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python app.py            # serves http://127.0.0.1:5050
```

> Port 5050 is used instead of 5000 because macOS reserves :5000 for the AirPlay Receiver.
> Override with `PORT=8000 python app.py`.

## Deploy with Docker

The app ships production-ready behind **gunicorn** (multi-worker, threaded) with a
container `HEALTHCHECK` on `/healthz`.

```bash
# Build + run via compose (serves http://localhost:8080)
docker compose up --build -d

# …or with plain docker
docker build -t finance-dashboard .
docker run -d -p 8080:8080 --name finance finance-dashboard

# Logs / stop
docker compose logs -f
docker compose down
```

The same image runs on any container host (a VPS, Render, Fly.io, Railway, Cloud Run, ECS…).
Tune workers/threads via env vars: `WEB_CONCURRENCY`, `WEB_THREADS`, `PORT`, `LOG_LEVEL`.

### Production resilience

- **Retry/backoff** on Yahoo calls (429/5xx) via a shared `requests` session.
- **TTL caching** — quotes 20s, history 60s — cuts upstream calls and rate-limit risk.
- ⚠️ Yahoo often **blocks datacenter IPs**. If you see 429s on a cloud host, run it on a
  residential/VPS IP, increase cache TTLs, or front it with a proxy.

## API

| Endpoint | Description |
|----------|-------------|
| `GET /api/quote?symbols=BTC-USD,^GSPC` | Latest price + day change for one or more symbols |
| `GET /api/history?symbol=BTC-USD&range=1M` | OHLCV candles (`range` ∈ 1D,5D,1M,6M,YTD,1Y,5Y,MAX) |
| `GET /api/search?q=vanguard` | Symbol autocomplete |

## Notes & caveats

- Yahoo Finance is an **unofficial** data source (no API key). Intraday data is typically delayed ~15 min and the endpoints are rate-limited — fine for personal/dev use, not for production trading.
- "Real-time feed" here = polling on a 30s timer. For true streaming you'd add a WebSocket layer (Yahoo's streamer or a paid provider).
- Symbol conventions: crypto `BTC-USD`, FX `EURUSD=X`, indexes `^GSPC`/`^IXIC`, funds `VOO`/`VTI`.
