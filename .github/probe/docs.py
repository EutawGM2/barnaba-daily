import re, sys, requests, html
UA = {"User-Agent": "BarnabaDailyBot/1.0 (personal news reader)"}
for u in sys.argv[1:]:
    try:
        r = requests.get(u, headers=UA, timeout=25)
        links = re.findall(r'href="([^"]+\.(?:pdf|docx?|xlsx?)[^"]*)"[^>]*>(.{0,120}?)</a>', r.text, re.I | re.S)
        out = [f"{html.unescape(re.sub('<[^>]+>', '', t)).strip()[:50]} -> {h[-90:]}" for h, t in links]
        text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<script.*?</script>|<style.*?</style>|<[^>]+>", " ", r.text, flags=re.S)))
        main = text[text.find("Skip"):][:0]
        print(f"::notice title=DOCS {u[:80]}::HTTP {r.status_code}; {len(out)} docs | " + " || ".join(out[:25])[:1900])
        if not out:
            print(f"::notice title=TEXT {u[:80]}::{text[:1900]}")
    except Exception as ex:
        print(f"::notice title=DOCS {u[:80]}::error {ex}")
