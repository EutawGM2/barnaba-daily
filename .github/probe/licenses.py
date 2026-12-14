"""Temporary: look at liquor-license sources and report what links they offer."""
import re, sys, requests
UA = {"User-Agent": "BarnabaDailyBot/1.0 (personal news reader)"}
PAGES = sys.argv[1:]
KEY = re.compile(r"agenda|hearing|placard|application|notice|license|licen[cs]e|docket|minutes|pdf|transfer|new", re.I)
for u in PAGES:
    try:
        r = requests.get(u, headers=UA, timeout=25)
        links = re.findall(r'href="([^"]+)"[^>]*>([^<]{0,80})', r.text)
        hits = [f"{t.strip()[:40]} -> {h[:110]}" for h, t in links if KEY.search(h + " " + t)]
        seen, out = set(), []
        for h in hits:
            if h not in seen:
                seen.add(h); out.append(h)
        msg = f"HTTP {r.status_code}, {len(r.text)} bytes, {r.headers.get('content-type','')[:30]} | " + " || ".join(out[:14])
    except Exception as ex:
        msg = f"error {type(ex).__name__}"
    print(f"::notice title={u[:90]}::{msg[:1800]}")
