"""Temporary probe: checks the Film data sources answer from GitHub Actions."""
import re, requests
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
def show(name, url, pat=None, n=2500):
    try:
        r = requests.get(url, headers=UA, timeout=30)
        print(f"\n===== {name}: {r.status_code} {len(r.text)} bytes")
        t = r.text
        if pat:
            m = re.search(pat, t, re.S)
            t = t[m.start():] if m else t
        print(re.sub(r"\s+", " ", t[:n]))
    except Exception as e:
        print(f"\n===== {name}: ERROR {e}")
show("BOM weekend list", "https://www.boxofficemojo.com/weekend/by-year/2026/", r"<table")
show("BOM latest weekend", "https://www.boxofficemojo.com/weekend/2026W50/", r"<table", 4000)
show("Numbers weekend", "https://www.the-numbers.com/weekend-box-office-chart", r"<table", 1500)
show("AwardsWatch calendar", "https://awardswatch.com/2026-2027-film-awards-calendar/", r"(?i)january", 5000)
show("TMDB no key", "https://api.themoviedb.org/3/movie/now_playing", None, 300)
show("Wikipedia 99th", "https://en.wikipedia.org/w/api.php?action=parse&page=99th_Academy_Awards&prop=wikitext&format=json&section=0", None, 1500)
show("GoldDerby odds", "https://www.goldderby.com/odds/combined-odds/oscars-2027-predictions-best-picture/", r"(?i)best picture", 1500)
