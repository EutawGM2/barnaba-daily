"""Markets desk → My Holdings, Index Board, This Week and Earnings. Builds one summary and saves it to KV (key "markets").

  Holdings:    your holdings (watchlist "holding") from Yahoo Finance's public chart data: a year of daily prices,
               returns over 1 month, year to date, 1, 5 and 10 years, and the dividends paid.
  Index Board: your US and international indexes plus rates, oil, gold, the dollar, the VIX and bitcoin (Yahoo),
               a sector heatmap (the 11 S&P 500 sector funds, XLK to XLRE, over a day, week, month, YTD and year),
               Treasury yields from the US Treasury's daily yield curve, and CNN's Fear & Greed gauge.
  This Week:   Fed meetings (scraped from the Federal Reserve's FOMC calendar), the big government reports
               (from the official 2027 release schedule, plus BEA's live calendar), weekly jobless claims and
               market holidays, each with a plain-English line on why it matters.
  Earnings:    last week's and the next two weeks' earnings reports (Finnhub's free calendar), the biggest
               companies only, with beverage companies, big retailers and your funds' largest holdings flagged.

No AI is used, so nothing here depends on Gemini. Every source is free and needs no new key.

Usage: python ingest/markets.py [--dry-run]   (--dry-run prints what it finds and saves nothing)
"""
from __future__ import annotations

import html
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import requests

sys.path.insert(0, os.path.dirname(__file__))

DRY = "--dry-run" in sys.argv
NY = ZoneInfo("America/New_York")
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
YAHOO = "https://query1.finance.yahoo.com"
FINNHUB = "https://finnhub.io/api/v1"
FED_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"
BEA_ICS = "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics"
TREASURY = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{y}/all"
            "?type=daily_treasury_yield_curve&field_tdr_date_value={y}&page&_format=csv")
FNG = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata"

SEED = {"holding": ["VOO", "VXUS", "VTI"],
        "us_index": ["S&P 500", "Dow Jones", "Nasdaq Composite", "NYSE Composite"],
        "intl_index": ["FTSE 100", "DAX", "Nikkei 225", "Hang Seng"]}
# Same names as src/live.js, so the board and the live strip agree.
INDEXES = {
    "S&P 500": "^GSPC", "Dow Jones": "^DJI", "Nasdaq Composite": "^IXIC", "Nasdaq": "^IXIC", "NYSE Composite": "^NYA",
    "Russell 2000": "^RUT", "FTSE 100": "^FTSE", "DAX": "^GDAXI", "Nikkei 225": "^N225", "Hang Seng": "^HSI",
    "CAC 40": "^FCHI", "Euro Stoxx 50": "^STOXX50E", "TSX": "^GSPTSE", "Shanghai Composite": "000001.SS", "VIX": "^VIX",
}
# The rest of the board: (name, symbol, what it is, unit)
EXTRAS = [
    ("10-Yr Treasury", "^TNX", "The interest rate on 10-year US government bonds. It steers mortgage and loan rates.", "%"),
    ("VIX", "^VIX", "Wall Street's \"fear gauge\": how big a swing traders expect in the S&P 500. Above 20 is jittery, above 30 is fear.", ""),
    ("Crude Oil", "CL=F", "US oil, dollars a barrel. It feeds gas, freight and packaging costs.", "$"),
    ("Gold", "GC=F", "Dollars an ounce. Investors buy it when they're nervous.", "$"),
    ("US Dollar", "DX-Y.NYB", "The dollar against six major currencies. A strong dollar makes imports (and VXUS's foreign stocks) cheaper.", ""),
    ("Bitcoin", "BTC-USD", "The biggest cryptocurrency, in dollars. Trades around the clock.", "$"),
]
# The sector heatmap on the Index Board: the 11 S&P 500 sectors, each through its SPDR fund, plus SPY to compare.
# (symbol, short name for the tile, what's in it)
SECTORS = [
    ("XLK", "Tech", "Technology: Nvidia, Apple, Microsoft, Broadcom, chips and software."),
    ("XLC", "Communication", "Communication: Google, Meta, Netflix, phone and cable companies."),
    ("XLY", "Consumer Disc.", "Things people want but can skip: Amazon, Tesla, Home Depot, McDonald's, restaurants and travel."),
    ("XLP", "Staples", "Things people buy anyway: Walmart, Costco, Procter & Gamble, Coca-Cola, Pepsi, Constellation, Molson Coors."),
    ("XLF", "Financials", "Banks, card companies and insurers: Berkshire, JPMorgan, Visa, Mastercard."),
    ("XLV", "Health Care", "Drug makers, insurers and device makers: Eli Lilly, UnitedHealth, J&J."),
    ("XLI", "Industrials", "Factories, railroads, airlines, defense: GE, Caterpillar, RTX, UPS."),
    ("XLE", "Energy", "Oil and gas: Exxon, Chevron, ConocoPhillips. Moves with crude prices."),
    ("XLB", "Materials", "Chemicals, metals, packaging (including cans and glass): Linde, Sherwin-Williams, Ball."),
    ("XLU", "Utilities", "Power and water companies. Steady payers that act a bit like bonds."),
    ("XLRE", "Real Estate", "Landlords of towers, warehouses, data centers and apartments. Sensitive to interest rates."),
]
SECTOR_BENCH = ("SPY", "S&P 500")

# What each fund is, in plain words. Other tickers get Yahoo's name only.
FUNDS = {
    "VOO": {"blurb": "The 500 biggest US companies (the S&P 500).", "expense": 0.03, "region": "us"},
    "VTI": {"blurb": "The whole US stock market: about 3,600 companies, big and small.", "expense": 0.03, "region": "us"},
    "VXUS": {"blurb": "About 8,000 companies outside the US, in Europe, Asia, Canada and emerging markets.", "expense": 0.05, "region": "intl"},
}
# Earnings worth flagging: beverage companies, big retailers that sell beer and RTDs, and your funds' biggest holdings.
INDUSTRY = {"STZ", "BUD", "TAP", "SAM", "DEO", "BF.B", "BF-B", "MGPI", "KO", "PEP", "KDP", "MNST", "CELH", "COKE",
            "HEINY", "CCEP", "PRMB", "VITL", "DNUT", "ABEV", "FIZZ"}
RETAIL = {"WMT", "COST", "TGT", "KR", "CASY", "ACI", "DG", "DLTR", "BJ", "TOST", "SFM", "WBA"}
FUND_TOP = {"NVDA", "AAPL", "MSFT", "AMZN", "META", "AVGO", "GOOGL", "GOOG", "TSLA", "BRK.B", "JPM", "LLY", "V", "XOM",
            "UNH", "MA", "TSM", "ASML", "SAP", "NVO", "TM", "NSRGY", "AZN", "SHEL", "HSBC", "BABA", "TCEHY", "SONY"}

# ---------------------------------------------------------------- the calendar's fixed dates
# From the Office of Management and Budget's "Schedule of Release Dates for Principal Federal Economic Indicators
# for 2027" (whitehouse.gov, October 2026). Day of the month for January..December. BLS blocks robots, so its
# own calendar can't be read; these dates are the official ones. Add 2028's row when OMB publishes it.
OMB = {
    2027: {
        "jobs": [8, 5, 5, 2, 7, 4, 2, 6, 3, 8, 5, 3],
        "cpi": [13, 11, 10, 13, 12, 10, 14, 11, 14, 14, 10, 10],
        "ppi": [14, 12, 12, 14, 13, 11, 15, 10, 10, 15, 12, 15],
        "retail": [15, 17, 16, 16, 14, 16, 16, 16, 16, 15, 16, 15],
        "pce": [28, 25, 31, 29, 27, 25, 29, 25, 30, 28, 24, 22],
        "gdp": [28, 25, 31, 29, 27, 25, 29, 25, 30, 28, 24, 22],
    },
}
GDP_ROUND = ["advance", "second", "third"]  # GDP estimates come in threes per quarter, starting in Jan, Apr, Jul, Oct
EVENTS = {
    "fomc": ("Fed decision on interest rates", "2:00 PM", "high",
             "The Federal Reserve sets its key interest rate. Any surprise moves stocks, bonds and mortgage rates the same afternoon."),
    "jobs": ("Jobs report", "8:30 AM", "high",
             "How many jobs the economy added last month and the unemployment rate. The single report markets watch most."),
    "cpi": ("Inflation (CPI)", "8:30 AM", "high",
            "How fast prices rose last month. Hotter inflation makes Fed rate cuts less likely, which stocks don't like."),
    "ppi": ("Wholesale prices (PPI)", "8:30 AM", "medium",
            "What businesses pay their suppliers. It often hints at where store prices are headed."),
    "retail": ("Retail sales", "8:30 AM", "medium",
               "How much Americans spent in stores, restaurants and bars last month. A read on the consumer, and on beer demand."),
    "pce": ("Spending & the Fed's inflation gauge (PCE)", "8:30 AM", "high",
            "Personal income and spending, and the PCE price index: the inflation number the Fed itself targets."),
    "gdp": ("GDP", "8:30 AM", "high", "The size and growth of the whole US economy last quarter."),
    "claims": ("Weekly jobless claims", "8:30 AM", "low",
               "How many people filed for unemployment last week. A quick early read on layoffs."),
    "holiday": ("Markets closed", "", "info", "US stock and bond markets are closed for the holiday."),
    "early": ("Early close, 1:00 PM", "", "info", "US stock markets close early; bond markets close at 2:00 PM."),
}
# NYSE holidays and early closes (nyse.com). Add the next year's when NYSE posts it.
HOLIDAYS = {
    "2026-12-25": "Christmas", "2027-01-01": "New Year's Day", "2027-01-18": "Martin Luther King Jr. Day",
    "2027-02-15": "Presidents' Day", "2027-03-26": "Good Friday", "2027-05-31": "Memorial Day",
    "2027-06-18": "Juneteenth (observed)", "2027-07-05": "Independence Day (observed)", "2027-09-06": "Labor Day",
    "2027-11-25": "Thanksgiving", "2027-12-24": "Christmas (observed)",
}
EARLY = {"2026-12-24": "Christmas Eve", "2027-11-26": "Day after Thanksgiving"}
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def get(url: str, **kw) -> requests.Response:
    r = requests.get(url, headers=UA, timeout=40, **kw)
    r.raise_for_status()
    return r


def r2(x, n=2):
    return None if x is None else round(float(x), n)


# ---------------------------------------------------------------- watchlists
def watchlists() -> dict:
    if not os.environ.get("CLOUDFLARE_API_TOKEN"):
        return dict(SEED)
    try:
        from cloudflare import D1
        w: dict = {}
        for r in D1().query("SELECT kind, value FROM watchlists WHERE kind IN ('holding','us_index','intl_index')"):
            w.setdefault(r["kind"], []).append(r["value"])
        return {k: w.get(k) or v for k, v in SEED.items()} if w else dict(SEED)
    except Exception as ex:  # noqa: BLE001
        print(f"Watchlists failed, using the seed list: {ex}")
        return dict(SEED)


# ---------------------------------------------------------------- prices
def chart(symbol: str, rng: str, interval: str, divs: bool = False) -> dict:
    params = {"range": rng, "interval": interval}
    if divs:
        params["events"] = "div"
    j = get(f"{YAHOO}/v8/finance/chart/{requests.utils.quote(symbol)}", params=params).json()
    return j["chart"]["result"][0]


def series(res: dict) -> list[tuple[int, float]]:
    ts = res.get("timestamp") or []
    q = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    adj = ((res.get("indicators") or {}).get("adjclose") or [{}])[0].get("adjclose")
    closes = q.get("close") or []
    out = []
    for i, t in enumerate(ts):
        c = closes[i] if i < len(closes) else None
        if c is not None and c > 0:
            out.append((t, c, adj[i] if adj and i < len(adj) and adj[i] is not None else c))
    return out


def ret_since(pts, price, days=None, since: date | None = None):
    """Percent change from the last close on or before the cut-off to `price`."""
    if not pts or price is None:
        return None
    cut = since or (datetime.now(NY).date() - timedelta(days=days))
    base = None
    for t, c, _ in pts:
        if datetime.fromtimestamp(t, NY).date() <= cut:
            base = c
        else:
            break
    if base is None:
        return None
    return r2((price / base - 1) * 100)


def thin(pts, n=130):
    """Keeps about n points, always the last one, for a small chart."""
    step = max(1, -(-len(pts) // n))
    keep = [p for i, p in enumerate(pts) if i % step == 0]
    if pts and keep[-1] is not pts[-1]:
        keep.append(pts[-1])
    return keep


def quote_block(sym: str, name: str | None = None, points: bool = False) -> dict:
    """A year of daily prices plus the headline numbers, for one ticker."""
    res = chart(sym, "1y", "1d", divs=True)
    m = res["meta"]
    pts = series(res)
    price = m.get("regularMarketPrice")
    # chartPreviousClose is the close a year ago here, so take the day before's close from the series.
    prev = None
    if pts:
        # Compare dates in the exchange's own time zone (Tokyo's or bitcoin's day isn't New York's).
        off = m.get("gmtoffset") or 0
        local = lambda t: datetime.fromtimestamp(t + off, timezone.utc).date()  # noqa: E731
        same_day = local(pts[-1][0]) == local(m.get("regularMarketTime", 0))
        prev = (pts[-2][1] if len(pts) > 1 else None) if same_day else pts[-1][1]
    today = datetime.now(NY).date()
    small = thin(pts)
    closes = [p[1] for p in pts]
    since = {"m1": ret_since(pts, price, 30), "m3": ret_since(pts, price, 91),
             "ytd": ret_since(pts, price, since=date(today.year, 1, 1) - timedelta(days=1)), "y1": ret_since(pts, price, 365)}
    if points and price:
        # For a rate (the 10-year yield), the change in points means more than a percent of a percent.
        since = {k: (None if v is None else r2(price - price / (1 + v / 100))) for k, v in since.items()}
    return {
        "symbol": sym, "name": name or m.get("longName") or m.get("shortName") or sym,
        "price": r2(price), "prev": r2(prev), "pct": r2((price / prev - 1) * 100) if price and prev else None,
        "at": m.get("regularMarketTime"), "currency": m.get("currency"),
        "hi52": r2(max(closes + [price or 0])) if closes else None, "lo52": r2(min(closes + ([price] if price else []))) if closes else None,
        "ret": since, "points": points,
        "chart": {"t0": small[0][0] if small else None, "t": [p[0] for p in small], "c": [r2(p[1]) for p in small]},
        "_divs": (res.get("events") or {}).get("dividends") or {},
    }


def holding(sym: str) -> dict:
    q = quote_block(sym)
    f = FUNDS.get(sym, {})
    q.update({"blurb": f.get("blurb"), "expense": f.get("expense"), "region": f.get("region") or ("intl" if sym.startswith("VX") else "us")})
    # Ten years of month-end prices (with dividends reinvested) for the 5- and 10-year averages and the calculator.
    try:
        long = series(chart(sym, "10y", "1mo"))
        if len(long) > 13:
            last = long[-1][2]
            for yrs in (5, 10):
                if len(long) >= yrs * 12:
                    first = long[-(yrs * 12) - 1][2] if len(long) > yrs * 12 else long[0][2]
                    q["ret"][f"y{yrs}a"] = r2(((last / first) ** (1 / yrs) - 1) * 100)
            span = (long[-1][0] - long[0][0]) / (365.25 * 86400)
            q["ret"]["since"] = {"years": r2(span, 1), "avg": r2(((last / long[0][2]) ** (1 / span) - 1) * 100) if span > 1 else None}
    except Exception as ex:  # noqa: BLE001
        print(f"  {sym} long history failed: {ex}")
    # Dividends: the last year's payments and the trailing yield. (A 2-year look so the list isn't empty in January.)
    divs = sorted(((v.get("date"), v.get("amount")) for v in q.pop("_divs").values()), key=lambda x: x[0] or 0)
    try:
        d2 = chart(sym, "2y", "1mo", divs=True)
        divs = sorted({(v.get("date"), v.get("amount")) for v in ((d2.get("events") or {}).get("dividends") or {}).values()} | set(divs),
                      key=lambda x: x[0] or 0)
    except Exception:  # noqa: BLE001
        pass
    # A year's worth of payments: the last 4 for a quarterly payer (worked out from the gaps between payments),
    # so a December payment a few days early doesn't count twice.
    divs = [(t, a) for t, a in divs if t and a]
    gaps = sorted(divs[i + 1][0] - divs[i][0] for i in range(len(divs) - 1))
    per_year = max(1, min(12, round(365 * 86400 / gaps[len(gaps) // 2]))) if gaps else 1
    recent = divs[-per_year:] if divs and divs[-1][0] >= time.time() - 400 * 86400 else []
    ttm = sum(a for _, a in recent)
    q["dividends"] = {"recent": [{"date": datetime.fromtimestamp(t, NY).date().isoformat(), "amount": r2(a, 4)} for t, a in divs[-8:]],
                      "ttm": r2(ttm, 4), "yield": r2(ttm / q["price"] * 100) if q["price"] and ttm else None,
                      "per_year": per_year if recent else 0}
    return q


def board(w: dict) -> list[dict]:
    rows = []
    seen = set()
    named = [(n, INDEXES.get(n) or (n if re.fullmatch(r"[\^A-Z0-9.=-]{1,12}", n) else None), "us") for n in w.get("us_index", [])]
    named += [(n, INDEXES.get(n) or (n if re.fullmatch(r"[\^A-Z0-9.=-]{1,12}", n) else None), "intl") for n in w.get("intl_index", [])]
    for n, s, group in named:
        if s and s not in seen:
            seen.add(s)
            rows.append({"name": n, "symbol": s, "group": group})
    for n, s, why, unit in EXTRAS:
        if s not in seen:
            seen.add(s)
            rows.append({"name": n, "symbol": s, "group": "other", "why": why, "unit": unit})
    out = []
    for r in rows:
        try:
            q = quote_block(r["symbol"], r["name"], points=r.get("unit") == "%")
            q.pop("_divs", None)
            # Just the last 3 months for the board's small charts.
            c = q["chart"]
            cut = time.time() - 92 * 86400
            keep = [i for i, t in enumerate(c["t"]) if t >= cut]
            q["chart3"] = [c["c"][i] for i in keep]
            q["chart"] = {"t": c["t"][::2] + ([c["t"][-1]] if len(c["t"]) % 2 == 0 else []),
                          "c": c["c"][::2] + ([c["c"][-1]] if len(c["c"]) % 2 == 0 else [])}
            out.append({**r, **q})
        except Exception as ex:  # noqa: BLE001
            print(f"  board {r['symbol']} failed: {ex}")
        time.sleep(0.3)
    return out


def sectors() -> list[dict]:
    """Each sector fund's return today, over the last week (5 trading days), month, year to date and year."""
    out = []
    for sym, short, what in [*SECTORS, (*SECTOR_BENCH, "")]:
        try:
            res = chart(sym, "1y", "1d")
            m = res["meta"]
            pts = series(res)
            price = m.get("regularMarketPrice")
            if not pts or not price:
                continue
            off = m.get("gmtoffset") or 0
            local = lambda t: datetime.fromtimestamp(t + off, timezone.utc).date()  # noqa: E731
            closes = [p[1] for p in pts]
            # If the last daily bar is today's, the closes before it are the earlier sessions.
            if local(pts[-1][0]) == local(m.get("regularMarketTime", 0)):
                closes = closes[:-1]
            back = lambda n: closes[-n] if len(closes) >= n else None  # noqa: E731
            chg = lambda base: r2((price / base - 1) * 100) if base else None  # noqa: E731
            today = datetime.now(NY).date()
            out.append({"symbol": sym, "short": short, "what": what, "price": r2(price), "at": m.get("regularMarketTime"),
                        "ret": {"d1": chg(back(1)), "w1": chg(back(5)), "m1": ret_since(pts, price, 30),
                                "ytd": ret_since(pts, price, since=date(today.year, 1, 1) - timedelta(days=1)),
                                "y1": ret_since(pts, price, 365)}})
        except Exception as ex:  # noqa: BLE001
            print(f"  sector {sym} failed: {ex}")
        time.sleep(0.3)
    return out


def treasury() -> dict | None:
    """Today's yield curve from the US Treasury, with the curve a month and a year ago to compare."""
    today = datetime.now(NY).date()
    rows = []
    for y in (today.year - 1, today.year):
        try:
            text = get(TREASURY.format(y=y)).text.strip().splitlines()
        except Exception as ex:  # noqa: BLE001
            print(f"  Treasury {y} failed: {ex}")
            continue
        head = [h.strip('"') for h in text[0].split(",")]
        for line in text[1:]:
            v = line.split(",")
            try:
                d = datetime.strptime(v[0], "%m/%d/%Y").date()
            except ValueError:
                continue
            rows.append((d, {head[i]: float(v[i]) for i in range(1, len(v)) if i < len(head) and v[i]}))
    if not rows:
        return None
    rows.sort(key=lambda x: x[0])
    keys = ["1 Mo", "3 Mo", "6 Mo", "1 Yr", "2 Yr", "5 Yr", "10 Yr", "30 Yr"]

    def near(days):
        cut = rows[-1][0] - timedelta(days=days)
        best = None
        for d, v in rows:
            if d <= cut:
                best = (d, v)
        return best

    def pick(dv):
        return None if not dv else {"date": dv[0].isoformat(), "y": {k: dv[1].get(k) for k in keys}}

    now = rows[-1]
    two, ten = now[1].get("2 Yr"), now[1].get("10 Yr")
    return {"keys": keys, "now": pick(now), "month": pick(near(30)), "year": pick(near(365)),
            "spread": r2(ten - two) if two is not None and ten is not None else None,
            "ten_hist": [r2(v.get("10 Yr")) for _, v in rows[-130:] if v.get("10 Yr") is not None],
            "source": "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve"}


def fear_greed() -> dict | None:
    try:
        j = get(FNG).json()["fear_and_greed"]
    except Exception as ex:  # noqa: BLE001
        print(f"  Fear & Greed failed: {ex}")
        return None
    return {"score": round(j["score"]), "rating": j.get("rating"), "prev": round(j.get("previous_close") or 0),
            "week": round(j.get("previous_1_week") or 0), "month": round(j.get("previous_1_month") or 0),
            "year": round(j.get("previous_1_year") or 0), "source": "https://www.cnn.com/markets/fear-and-greed"}


# ---------------------------------------------------------------- calendar
def fomc_dates() -> list[dict]:
    """Meeting dates from the Fed's FOMC calendar page. A '*' means new economic projections and the dot plot."""
    raw = get(FED_URL).text
    # The page's own layout first: a "2027 FOMC Meetings" heading, then month and date boxes ("January", "26-27*").
    out = []
    parts = re.split(r"(\d{4}) FOMC Meetings", raw)
    for i in range(1, len(parts) - 1, 2):
        year = int(parts[i])
        for mo, dd in re.findall(r'fomc-meeting__month[^>]*>\s*(?:<strong>)?\s*([A-Za-z/]+)\s*(?:</strong>)?\s*</div>\s*'
                                 r'<div[^>]*fomc-meeting__date[^>]*>\s*([^<]{1,30})<', parts[i + 1]):
            m = re.match(r"(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*(\*)?", dd.strip())
            mi = next((k for k, n in enumerate(MONTHS) if n.startswith(mo.split("/")[-1][:3])), None)
            if not m or mi is None or "unscheduled" in dd.lower() or "notation" in dd.lower():
                continue
            try:
                out.append({"date": date(year, mi + 1, int(m.group(2) or m.group(1))).isoformat(), "projections": bool(m.group(3))})
            except ValueError:
                continue
    if out:
        return dedupe_meetings(out)
    # If the layout changed, read the plain text instead.
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"\s+", " ", t)
    out = []
    mon = "|".join(MONTHS + ["Jan", "Feb", "Mar", "Apr", "Jun", "Jul", "Aug", "Sep", "Sept", "Oct", "Nov", "Dec"])
    parts = re.split(r"(\d{4}) FOMC Meetings", t)
    for i in range(1, len(parts) - 1, 2):
        year = int(parts[i])
        seg = parts[i + 1][:6000]
        for m in re.finditer(rf"\b({mon})(?:/({mon}))?\.? (\d{{1,2}})(?:[-–](\d{{1,2}}))?(\*)?(?! \d{{4}})", seg):
            m1, m2, d1, d2, star = m.groups()
            month = m2 or m1
            mi = next((k for k, n in enumerate(MONTHS) if n.startswith(month[:3])), None)
            if mi is None:
                continue
            day = int(d2 or d1)
            # "April/May 30-1": the second day is in the second month.
            try:
                dt = date(year, mi + 1, day)
            except ValueError:
                continue
            if "notation vote" in seg[m.end():m.end() + 40].lower() or "unscheduled" in seg[m.end():m.end() + 40].lower():
                continue
            out.append({"date": dt.isoformat(), "projections": bool(star)})
    return dedupe_meetings(out)


def dedupe_meetings(out: list[dict]) -> list[dict]:
    # De-duplicate and keep the meetings in order. A meeting's two days can show up separately: keep the second
    # (decision) day, and keep the projections mark if either had it.
    uniq: list[dict] = []
    for e in sorted(out, key=lambda x: x["date"]):
        if uniq and (date.fromisoformat(e["date"]) - date.fromisoformat(uniq[-1]["date"])).days <= 1:
            e = {"date": e["date"], "projections": e["projections"] or uniq[-1]["projections"]}
            uniq[-1] = e
        else:
            uniq.append(e)
    return uniq


def bea_events() -> list[dict]:
    """GDP and spending/PCE dates from BEA's live calendar (fills in the end of 2026 and any changes)."""
    out = []
    text = get(BEA_ICS).text.replace("\r\n ", "").replace("\n ", "")
    for ev in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", text, re.S):
        s = re.search(r"SUMMARY:(.*)", ev)
        d = re.search(r"DTSTART[^:]*:(\d{8})T?(\d{6})?Z?", ev)
        if not s or not d:
            continue
        title = s.group(1).strip().replace("\\,", ",")
        kind = "gdp" if title.startswith("Gross Domestic Product") else "pce" if title.startswith("Personal Income and Outlays") else None
        if not kind:
            continue
        out.append({"date": f"{d.group(1)[:4]}-{d.group(1)[4:6]}-{d.group(1)[6:]}", "kind": kind, "detail": title})
    return out


def calendar() -> dict:
    today = datetime.now(NY).date()
    start = today - timedelta(days=today.weekday())  # this Monday
    if today.weekday() >= 5:  # on the weekend, start with next week
        start += timedelta(days=7)
    end = start + timedelta(days=48)
    ev: list[dict] = []

    def add(d: date, kind: str, detail: str = "", **extra):
        if start - timedelta(days=7) <= d <= end:
            name, at, level, why = EVENTS[kind]
            ev.append({"date": d.isoformat(), "kind": kind, "name": name, "time": at, "level": level, "why": why,
                       "detail": detail, **extra})

    try:
        meetings = fomc_dates()
        print(f"  FOMC: {len(meetings)} meetings found")
    except Exception as ex:  # noqa: BLE001
        print(f"  FOMC calendar failed: {ex}")
        meetings = []
    for m in meetings:
        d = date.fromisoformat(m["date"])
        add(d, "fomc", "With new forecasts and the \"dot plot\" of where rates are headed; Chair's press conference at 2:30 PM."
            if m["projections"] else "Chair's press conference at 2:30 PM.")
    for y, table in OMB.items():
        for kind, days in table.items():
            for mi, day in enumerate(days):
                d = date(y, mi + 1, day)
                month_before = MONTHS[(mi - 1) % 12]
                if kind == "gdp":
                    q = ((mi // 3) + 3) % 4 + 1
                    qy = y if mi >= 3 else y - 1
                    detail = f"Q{q} {qy}, {GDP_ROUND[mi % 3]} estimate"
                elif kind in ("jobs", "cpi", "ppi", "retail", "pce"):
                    detail = f"For {month_before}"
                else:
                    detail = ""
                add(d, kind, detail)
    try:
        have = {(e["date"], e["kind"]) for e in ev}
        for b in bea_events():
            d = date.fromisoformat(b["date"])
            if (b["date"], b["kind"]) not in have:
                add(d, b["kind"], b["detail"])
    except Exception as ex:  # noqa: BLE001
        print(f"  BEA calendar failed: {ex}")
    # Jobless claims: every Thursday; a Thursday holiday moves them to Wednesday.
    d = start - timedelta(days=7)
    while d <= end:
        th = d + timedelta(days=(3 - d.weekday()) % 7)
        if th.isoformat() in HOLIDAYS:
            th -= timedelta(days=1)
        add(th, "claims")
        d += timedelta(days=7)
    for ds, n in HOLIDAYS.items():
        add(date.fromisoformat(ds), "holiday", n)
    for ds, n in EARLY.items():
        add(date.fromisoformat(ds), "early", n)
    order = {"holiday": 0, "early": 1, "fomc": 2, "jobs": 3, "cpi": 4, "pce": 5, "gdp": 6, "ppi": 7, "retail": 8, "claims": 9}
    ev.sort(key=lambda e: (e["date"], order.get(e["kind"], 9)))
    nxt = next((m for m in meetings if m["date"] >= today.isoformat()), None)
    return {"start": start.isoformat(), "end": end.isoformat(), "events": ev, "next_fomc": nxt,
            "sources": {"Federal Reserve": FED_URL, "Release schedule (OMB)": "https://www.whitehouse.gov/omb/information-resources/statistical-programs-standards/",
                        "BEA": "https://www.bea.gov/news/schedule"}}


# ---------------------------------------------------------------- earnings
def earnings(old: dict | None) -> dict | None:
    key = os.environ.get("FINNHUB_API_KEY", "").strip()
    if not key:
        print("  No FINNHUB_API_KEY: skipping earnings")
        return None
    today = datetime.now(NY).date()
    # Same weeks as the app: this week (next week from Saturday on), the one before and the one after.
    monday = today - timedelta(days=today.weekday()) + timedelta(days=7 if today.weekday() >= 5 else 0)
    frm, to = monday - timedelta(days=7), monday + timedelta(days=13)
    j = get(f"{FINNHUB}/calendar/earnings", params={"from": frm.isoformat(), "to": to.isoformat(), "token": key}).json()
    rows = [r for r in j.get("earningsCalendar") or [] if r.get("symbol") and "." not in r["symbol"].replace("BF.B", "")]
    flag = lambda s: "industry" if s in INDUSTRY else "retail" if s in RETAIL else "funds" if s in FUND_TOP else None  # noqa: E731
    # The biggest reports by expected sales, plus every flagged company.
    big = sorted((r for r in rows if (r.get("revenueEstimate") or 0) >= 5e8), key=lambda r: -r["revenueEstimate"])[:80]
    pick = {r["symbol"]: r for r in big}
    for r in rows:
        if flag(r["symbol"]):
            pick[r["symbol"]] = r
    names = dict(((old or {}).get("names") or {}))
    caps = dict(((old or {}).get("caps") or {}))
    asked = 0
    for s in sorted(pick, key=lambda s: (not flag(s), -(pick[s].get("revenueEstimate") or 0))):
        if s in names or asked >= 55:
            continue
        try:
            p = get(f"{FINNHUB}/stock/profile2", params={"symbol": s, "token": key}).json()
            names[s] = p.get("name") or s
            caps[s] = p.get("marketCapitalization")
            asked += 1
            time.sleep(1.1)  # Finnhub's free plan allows 60 calls a minute
        except Exception as ex:  # noqa: BLE001
            print(f"  profile {s}: {ex}")
    out = []
    for s, r in pick.items():
        cap = caps.get(s) or 0  # millions of dollars
        f = flag(s)
        if not f and (not cap or cap < 15000):  # under $15 billion (or unknown): skip unless flagged
            continue
        eps, est = r.get("epsActual"), r.get("epsEstimate")
        result = None
        if eps is not None and est is not None:
            result = "beat" if eps > est + 0.005 else "missed" if eps < est - 0.005 else "matched"
        out.append({"symbol": s, "name": names.get(s, s), "date": r["date"], "hour": r.get("hour") or "",
                    "eps_est": r2(est), "eps": r2(eps), "rev_est": r.get("revenueEstimate"), "rev": r.get("revenueActual"),
                    "q": r.get("quarter"), "y": r.get("year"), "flag": f, "cap": r2(cap / 1000, 1) if cap else None, "result": result})
    out.sort(key=lambda e: (e["date"], {"bmo": 0, "dmh": 1, "amc": 2}.get(e["hour"], 1), -(e["cap"] or 0)))
    return {"from": frm.isoformat(), "to": to.isoformat(), "this_monday": monday.isoformat(), "reports": out,
            "names": names, "caps": caps}


# ---------------------------------------------------------------- main
def main() -> None:
    w = watchlists()
    print(f"Watchlists: {w}")
    result: dict = {"updated": int(time.time())}
    holds = []
    for s in w.get("holding", []):
        s = s.strip().upper()
        try:
            holds.append(holding(s))
            print(f"  holding {s}: ok")
        except Exception as ex:  # noqa: BLE001
            print(f"  holding {s} failed: {ex}")
        time.sleep(0.3)
    result["holdings"] = holds or None
    try:
        result["board"] = board(w) or None
    except Exception as ex:  # noqa: BLE001
        print(f"Board failed: {ex}")
        result["board"] = None
    try:
        result["sectors"] = sectors() or None
    except Exception as ex:  # noqa: BLE001
        print(f"Sectors failed: {ex}")
        result["sectors"] = None
    result["rates"] = treasury()
    result["fear_greed"] = fear_greed()
    try:
        result["calendar"] = calendar()
    except Exception as ex:  # noqa: BLE001
        print(f"Calendar failed: {ex}")
        result["calendar"] = None

    kv = None
    old: dict = {}
    if not DRY:
        from cloudflare import KV
        kv = KV()
        old = kv.get("markets") or {}
    try:
        result["earnings"] = earnings(old.get("earnings"))
    except Exception as ex:  # noqa: BLE001
        print(f"Earnings failed: {ex}")
        result["earnings"] = None
    if DRY:
        with open("markets-dry-run.json", "w") as fh:  # the test workflow keeps this file for a look at the pages
            json.dump(result, fh)
        short = json.loads(json.dumps(result))
        for h in short.get("holdings") or []:
            h["chart"] = f"{len(h['chart']['c'])} points"
        for b in short.get("board") or []:
            b["chart"] = f"{len(b['chart']['c'])} points"
            b["chart3"] = f"{len(b['chart3'])} points"
        if short.get("earnings"):
            short["earnings"].pop("names", None)
            short["earnings"].pop("caps", None)
        print(json.dumps(short, indent=1)[:20000])
        return
    # If one part failed this time, keep the last good copy of it rather than blanking the page.
    for k in ("holdings", "board", "sectors", "rates", "fear_greed", "calendar", "earnings"):
        if result.get(k) is None and old.get(k):
            result[k] = old[k]
    kv.put("markets", result)
    print("Saved to KV: markets")


if __name__ == "__main__":
    main()
