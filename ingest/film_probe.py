"""Temporary probe: checks the Film data sources answer from GitHub Actions."""
import re, html, requests
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
def get(u): return requests.get(u, headers=UA, timeout=30).text
def text(h): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " | ", h)))
t = get("https://www.boxofficemojo.com/weekend/by-year/2026/")
links = re.findall(r'href="(/weekend/2026W\d+/[^"]*)"', t)
print("weekend links", links[:3])
rows = re.findall(r"<tr>(.*?)</tr>", get("https://www.boxofficemojo.com" + links[0].split("?")[0]), re.S)
print("BOM title", re.search(r"<h1[^>]*>(.*?)</h1>", get("https://www.boxofficemojo.com" + links[0].split("?")[0]), re.S).group(1)[:200])
for r in rows[1:3]: print("ROW", r[:1500])
for r in rows[1:12]: print("TXT", text(r))
a = get("https://awardswatch.com/2026-2027-film-awards-calendar/")
i = a.find("entry-content")
body = text(a[i:i+200000])
j = body.find("DECEMBER")
print("AW", body[j:j+6000] if j >= 0 else body[:6000])
g = get("https://www.goldderby.com/odds/combined-odds/oscars-2027-predictions-best-picture/")
k = g.find("predictions-table") if "predictions-table" in g else g.lower().find("odds")
print("GD", text(g[k:k+8000])[:3000])
