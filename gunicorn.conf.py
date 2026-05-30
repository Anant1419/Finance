"""Gunicorn configuration for the Finance dashboard.

Run with:  gunicorn -c gunicorn.conf.py app:app
"""

import os

# Bind to all interfaces inside the container; PORT is overridable.
bind = f"0.0.0.0:{os.environ.get('PORT', '8080')}"

# yfinance calls are I/O-bound (network), so a few sync workers with several
# threads each handles concurrent requests well without a heavy memory cost.
workers = int(os.environ.get("WEB_CONCURRENCY", "2"))
threads = int(os.environ.get("WEB_THREADS", "4"))
worker_class = "gthread"

# Generous timeout: an uncached Yahoo fetch with retries can take a while.
timeout = 60
graceful_timeout = 30
keepalive = 5

accesslog = "-"   # log to stdout (captured by Docker)
errorlog = "-"
loglevel = os.environ.get("LOG_LEVEL", "info")
