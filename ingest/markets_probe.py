"""Temporary probe: checks the Markets data sources answer from GitHub Actions."""
import re, requests
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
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
show("FRED rel calendar", "https://fred.stlouisfed.org/releases/calendar?y=2027&m=1&vs=2027-01-01&ve=2027-01-31&view=month", r"(?i)employment situation", 1500)
show("FRED dates CPI", "https://fred.stlouisfed.org/releases/calendar?rid=10&y=2027", r"(?i)2027", 1500)
show("Yahoo ^TNX,DX", "https://query1.finance.yahoo.com/v7/finance/spark?symbols=%5ETNX,DX-Y.NYB,BTC-USD,CL%3DF&range=5d&interval=1d", None, 400, False)
show("Yahoo chart div", "https://query1.finance.yahoo.com/v8/finance/chart/VXUS?range=2y&interval=1mo&events=div", r'"events"', 800, False)
