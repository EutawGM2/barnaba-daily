import csv, io, json, urllib.request, zipfile
UA = {"User-Agent": "barnaba-daily-build/1.0 (personal app; one-time build)"}
def raw(u): return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=180).read()
for u in ["https://deldot.gov/", "https://deldot.gov/map/index.shtml", "https://www.deldot.gov/map/"]:
    try: urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=40); print("LINK 200", u)
    except Exception as ex: print("LINK ERR", u, ex)
z = zipfile.ZipFile(io.BytesIO(raw("https://download.geonames.org/export/dump/cities1000.zip")))
towns = []
for row in csv.reader(io.TextIOWrapper(z.open("cities1000.txt"), "utf-8"), delimiter="\t"):
    if row[8] != "US": continue
    lat, lon, pop = float(row[4]), float(row[5]), int(row[14] or 0)
    if 37.6 <= lat <= 40.9 and -78.6 <= lon <= -74.4 and pop >= 2500:
        towns.append([row[1], round(lat, 3), round(lon, 3), pop, row[10]])
print("TOWNS", len(towns)); print("TOWNJSON " + json.dumps(towns, ensure_ascii=False))
