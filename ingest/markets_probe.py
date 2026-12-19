"""Temporary probe: checks the Markets data sources answer from GitHub Actions."""
import os, re, requests
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
FH = os.environ.get("FINNHUB_API_KEY", "")
def show(name, url, pat=None, n=2500, strip=True):
    try:
        r = requests.get(url, headers=UA, timeout=30)
        print(f"\n===== {name}: {r.status_code} {len(r.text)} bytes")
        t = r.text
        if pat:
            m = re.search(pat, t, re.S)
            t = t[m.start():] if m else t
        if strip:
            t = re.sub(r"<script.*?</script>|<style.*?</style>", "", t, flags=re.S)
            t = re.sub(r"<[^>]+>", " ", t)
        print(re.sub(r"\s+", " ", t[:n]))
    except Exception as e:
        print(f"\n===== {name}: ERROR {e}")
show("Yahoo chart VOO 1y", "https://query1.finance.yahoo.com/v8/finance/chart/VOO?range=1y&interval=1d&events=div", None, 1500, False)
show("Yahoo chart 5y wk", "https://query1.finance.yahoo.com/v8/finance/chart/VTI?range=5y&interval=1wk", None, 600, False)
show("Yahoo spark multi 1y", "https://query1.finance.yahoo.com/v7/finance/spark?symbols=%5EGSPC,%5ETNX,CL%3DF,GC%3DF,DX-Y.NYB&range=1y&interval=1d", None, 800, False)
show("Yahoo quote v7", "https://query1.finance.yahoo.com/v7/finance/quote?symbols=VOO", None, 500, False)
show("Yahoo search", "https://query1.finance.yahoo.com/v1/finance/search?q=boston%20beer&quotesCount=5&newsCount=0", None, 800, False)
show("Finnhub earnings", f"https://finnhub.io/api/v1/calendar/earnings?from=2026-12-14&to=2027-01-31&token={FH}", None, 1200, False)
show("Finnhub economic", f"https://finnhub.io/api/v1/calendar/economic?from=2026-12-14&to=2027-01-31&token={FH}", None, 400, False)
show("Finnhub profile2", f"https://finnhub.io/api/v1/stock/profile2?symbol=STZ&token={FH}", None, 600, False)
show("Fed FOMC calendar", "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm", r"2027 FOMC Meetings", 2000)
show("BLS schedule ics", "https://www.bls.gov/schedule/news_release/bls.ics", None, 1500, False)
show("BLS schedule 2027", "https://www.bls.gov/schedule/2027/home.htm", None, 1000)
show("BEA schedule", "https://www.bea.gov/news/schedule", r"(?i)january", 2000)
show("BEA ics", "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics", None, 1200, False)
show("Census econ ind", "https://www.census.gov/economic-indicators/calendar-listview.html", r"(?i)retail", 1500)
show("Treasury yields", "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/2026/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv", None, 600, False)
show("Nasdaq earnings", "https://api.nasdaq.com/api/calendar/earnings?date=2027-01-21", None, 800, False)
show("CNN fear greed", "https://production.dataviz.cnn.io/index/fearandgreed/graphdata", None, 400, False)
