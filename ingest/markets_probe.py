"""Temporary probe: the OMB schedule of principal federal economic indicators (PDF)."""
import io, re, requests
from pypdf import PdfReader
UA = {"User-Agent": "Mozilla/5.0 (BarnabaDaily personal news app)"}
for url in ["https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf"]:
    try:
        r = requests.get(url, headers=UA, timeout=40)
        print(f"===== {url}: {r.status_code} {len(r.content)} bytes {r.headers.get('content-type')}")
        if r.ok and r.content[:4] == b"%PDF":
            pdf = PdfReader(io.BytesIO(r.content))
            print("pages", len(pdf.pages))
            for i, p in enumerate(pdf.pages[:6]):
                print(f"--- page {i}\n{p.extract_text()[:5000]}")
    except Exception as e:
        print("ERROR", e)
