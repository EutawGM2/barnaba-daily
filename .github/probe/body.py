import sys, requests, json
UA = {"User-Agent": "BarnabaDailyBot/1.0 (personal news reader)"}
for u in sys.argv[1:]:
    try:
        r = requests.get(u, headers=UA, timeout=25)
        t = r.text
        if "json" in r.headers.get("content-type", ""):
            d = r.json(); t = json.dumps([(l.get("id"), l.get("name")) for l in d.get("layers", [])])
        print(f"::notice title=BODY {u[:80]}::HTTP {r.status_code} {t[:1500]}".replace("\n", " "))
    except Exception as ex:
        print(f"::notice title=BODY {u[:80]}::error {ex}")
