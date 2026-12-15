"""Temporary: how many stories have photos, and can the rest get one from the article page?"""
import re, sys, concurrent.futures as cf
sys.path.insert(0, "ingest")
import requests
from cloudflare import D1

db = D1()
rows = db.query("""SELECT tab, CASE WHEN url LIKE 'https://news.google.com/%' THEN 'gn' ELSE 'direct' END AS kind,
  COUNT(*) AS n, SUM(CASE WHEN image IS NOT NULL AND image != '' THEN 1 ELSE 0 END) AS img
  FROM stories WHERE fetched_at > strftime('%s','now') - 3*86400 GROUP BY tab, kind ORDER BY tab, kind""")
for r in rows:
    print("COUNT|", r)
print("COLS|", db.query("SELECT * FROM stories LIMIT 1")[0].keys())
direct = db.query("""SELECT url FROM stories WHERE (image IS NULL OR image='') AND url NOT LIKE 'https://news.google.com/%'
  AND fetched_at > strftime('%s','now') - 86400 ORDER BY RANDOM() LIMIT 40""")
gn = db.query("""SELECT url FROM stories WHERE url LIKE 'https://news.google.com/%' ORDER BY RANDOM() LIMIT 5""")
UA = {"user-agent": "Mozilla/5.0 (compatible; BarnabaDaily/1.0; personal news reader)"}
OG = re.compile(r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)(?::src)?["\'][^>]*content=["\']([^"\']+)', re.I)
OG2 = re.compile(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]*(?:property|name)=["\'](?:og:image|twitter:image)', re.I)
def og(u):
    try:
        r = requests.get(u, headers=UA, timeout=8, stream=True)
        html = r.raw.read(250000, decode_content=True).decode("utf-8", "ignore")
        m = OG.search(html) or OG2.search(html)
        return r.status_code, (m.group(1)[:100] if m else None)
    except Exception as ex:
        return "ERR", str(ex)[:60]
with cf.ThreadPoolExecutor(10) as ex:
    res = list(ex.map(lambda r: (r["url"], og(r["url"])), direct))
ok = sum(1 for _, (c, i) in res if i and c == 200)
print(f"OG| {ok} of {len(res)} direct stories without a photo have one on the page")
for u, (c, i) in res[:40]:
    print("OG|", c, u[:70], "->", i)
for r in gn:
    try:
        x = requests.get(r["url"], headers=UA, timeout=8, allow_redirects=True)
        print("GN|", x.status_code, x.url[:90], len(x.text))
    except Exception as e:
        print("GN| ERR", e)
