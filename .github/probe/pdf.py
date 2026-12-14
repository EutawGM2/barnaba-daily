import io, sys, re, requests
from pypdf import PdfReader
UA = {"User-Agent": "BarnabaDailyBot/1.0 (personal news reader)"}
for u in sys.argv[1:]:
    r = requests.get(u, headers=UA, timeout=40)
    pdf = PdfReader(io.BytesIO(r.content))
    text = "\n".join((p.extract_text() or "") for p in pdf.pages[:3])
    text = re.sub(r"[ \t]+", " ", text)
    print(f"::notice title=PDF pages={len(pdf.pages)} {u[-60:]}::" + text[:3500].replace("%", "%25").replace("\n", "%0A"))
