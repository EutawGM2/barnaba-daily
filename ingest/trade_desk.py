"""The Trade dashboard: the AI reads each new trade story the way a Mid-Atlantic beer and beverage-alcohol
distributor would, and records:

  desk    which dashboard sections it belongs in (see DESKS)
  cov     which coverage area it falls in (see COVERAGE), for Chris's news weights
  impact  1 to 5: how much it matters to the business
  point   one sentence on why it matters (also the sales-meeting talking point)
  opp     for a possible new supplier: the kind of opportunity, the brand, and a 1-5 rating on each factor of the
          supplier opportunity score (see FACTORS). A factor the story gives no basis for is left blank (null),
          so the score only counts what the story actually says.

The AI works only from the headline and summary it's given. Scores are a first read to decide what to look into,
not a verdict.
"""
from __future__ import annotations

import json
import os

from ai import AIError, generate_json
from tags import TAG_CLAUDE_MODEL, TAG_MODELS

DESKS = {
    "competitors": "competing distributors (for example Reyes/Premium Distributors, Breakthru Beverage, Southern Glazer's, "
                   "Republic National, Chesapeake Beverage, Bond Distributing, Hop & Wine, Kysela) or competing brands' moves",
    "market": "Maryland, DC or Delaware market developments: licenses, liquor boards, openings and closings, ownership "
              "changes, new stores, developments, hotels, venues, events, tourism, local breweries, local alcohol laws",
    "consumer": "consumer trends: how people buy and drink (moderation, generations, price, channels, occasions, survey or scan data)",
    "products": "new products, line extensions, seasonal or limited releases, packaging changes",
    "opportunity": "a possible new supplier, account or category for the distributor",
    "risk": "closures, bankruptcy or financial trouble, layoffs, recalls, lawsuits, tariffs, taxes or rule changes that threaten business",
    "sales": "worth sharing with the distributor's sales team as a talking point with accounts",
}
OPP_TYPES = {
    "mid-atlantic expansion": "brand expanding into the Mid-Atlantic (MD, DC, DE, VA, PA, NJ, WV)",
    "neighboring states": "brand entering states next to Maryland",
    "seeking distribution": "brand actively looking for distributors",
    "changing distributors": "supplier changing distribution partners",
    "availability gap": "established brand with a public availability gap or shortage",
    "retail performance": "emerging brand with demonstrated retail sales performance",
    "international entry": "international supplier expanding into the United States",
    "chain authorization": "brand gaining meaningful chain authorization",
    "new account": "a new account worth calling on (a venue, retailer or event)",
    "new category": "a category worth adding",
}
# (key, label, default weight in %). Weights can be changed in Settings; the app applies them.
FACTORS = [
    ("velocity", "Demonstrated sales velocity", 20),
    ("growth", "Category growth potential", 15),
    ("fit", "Portfolio gap and strategic fit", 15),
    ("margin", "Gross profit potential", 15),
    ("support", "Supplier financial and marketing support", 10),
    ("difference", "Competitive differentiation", 10),
    ("ops", "Operational feasibility", 10),
    ("shelf", "Shelf life and inventory risk (5 = long shelf life, low risk)", 5),
]
# Chris's coverage areas. The app weights the Trade tab by these (weights are in src/trade.js and Settings).
COVERAGE = {
    "beer": "beer and craft beer",
    "rtd": "RTDs, canned cocktails, hard seltzer",
    "consumer": "consumer trends and sales data",
    "local": "local and regional market news (Maryland, DC, Delaware and neighbors)",
    "distribution": "distribution and competitive intelligence",
    "na": "non-alcoholic and functional beverages",
    "retail": "retail and on-premise developments (chains, bars, restaurants)",
    "legal": "legislation and regulation",
    "innovation": "innovation and emerging categories",
    "wine": "wine and traditional spirits",
}
BATCH = 20
MAX_CALLS = int(os.environ.get("TRADE_MAX_CALLS", "4"))


def system(portfolio: list[str], competitors: list[str]) -> str:
    return (
        "You are the market analyst for a beer and beverage-alcohol distributor in Maryland, DC and Delaware. "
        f"Its current suppliers and brands: {', '.join(portfolio) or 'not listed'}. Competing distributors: "
        f"{', '.join(competitors) or 'not listed'}. For each story, using ONLY its headline and summary, give:\n"
        f"- desk: zero or more of {json.dumps(list(DESKS))}. Meanings: "
        + "; ".join(f"{k} = {v}" for k, v in DESKS.items()) + ".\n"
        "Leave desk empty for stories that are neither about the drinks business nor about Maryland, DC or Delaware. "
        "Use market only for places in Maryland, DC or Delaware, and only when it touches bars, restaurants, stores, "
        "venues, events, visitors or alcohol rules.\n"
        f"- cov: the ONE coverage area that fits best, one of {json.dumps(list(COVERAGE))}: "
        + "; ".join(f"{k} = {v}" for k, v in COVERAGE.items()) + ".\n"
        "- impact: 1 (trivia) to 5 (changes how the distributor does business this year).\n"
        "- point: one plain sentence, at most 25 words, on why it matters to this distributor. No hype.\n"
        "- opp: only if desk includes opportunity, else null. An object with type (one of "
        f"{json.dumps(list(OPP_TYPES))}), brand (the brand or company, or null), note (one sentence on what to check next), "
        "and scores: an object rating each factor 1 (weak) to 5 (strong), or null when the story gives no basis: "
        + "; ".join(f"{k} = {label}" for k, label, _ in FACTORS) + ". Never guess a number the story doesn't support.\n"
        'Reply with JSON: {"stories": {"<n>": {"desk": [...], "cov": "beer", "impact": 3, "point": "...", "opp": null}, ...}} covering every n.'
    )


def prompt(batch: list[dict]) -> str:
    lines = ["Stories:"]
    for n, s in enumerate(batch):
        lines.append(json.dumps({"n": n, "outlet": s.get("source") or "", "title": s["title"],
                                 "summary": (s.get("summary") or "")[:280]}, ensure_ascii=False))
    return "\n".join(lines)


def clean(raw) -> dict:
    if not isinstance(raw, dict):
        return {"desk": "", "cov": None, "impact": None, "point": None, "opp": None}
    desk = [d for d in (raw.get("desk") or []) if isinstance(d, str) and d.strip().lower() in DESKS]
    desk = list(dict.fromkeys(d.strip().lower() for d in desk))
    cov = str(raw.get("cov") or "").strip().lower()
    cov = cov if cov in COVERAGE else None
    try:
        impact = max(1, min(5, int(raw.get("impact"))))
    except (TypeError, ValueError):
        impact = None
    point = raw.get("point")
    point = str(point).strip()[:240] if point else None
    opp = raw.get("opp")
    out_opp = None
    if "opportunity" in desk and isinstance(opp, dict):
        scores = {}
        for k, _, _ in FACTORS:
            v = (opp.get("scores") or {}).get(k)
            try:
                scores[k] = max(1, min(5, int(v))) if v is not None else None
            except (TypeError, ValueError):
                scores[k] = None
        t = str(opp.get("type") or "").strip().lower()
        out_opp = {"type": t if t in OPP_TYPES else "other",
                   "brand": (str(opp["brand"]).strip()[:80] if opp.get("brand") else None),
                   "note": (str(opp.get("note")).strip()[:240] if opp.get("note") else None), "scores": scores}
    return {"desk": ",".join(desk), "cov": cov, "impact": impact, "point": point, "opp": json.dumps(out_opp) if out_opp else None}


def read_stories(stories: list[dict], portfolio: list[str], competitors: list[str]) -> tuple[dict[str, dict], str]:
    """Returns ({story id: {desk, cov, impact, point, opp}}, status line)."""
    results, calls, used, errors = {}, 0, "", []
    sysmsg = system(portfolio, competitors)
    for i in range(0, len(stories), BATCH):
        if calls >= MAX_CALLS:
            break
        batch = stories[i:i + BATCH]
        calls += 1
        try:
            data, used = generate_json(sysmsg, prompt(batch), models=TAG_MODELS, tries=2, claude_model=TAG_CLAUDE_MODEL)
        except AIError as ex:
            errors.append(str(ex)[:200])
            break
        got = data.get("stories") if isinstance(data, dict) else None
        if not isinstance(got, dict):
            errors.append("answer had no stories")
            continue
        for n, raw in got.items():
            try:
                s = batch[int(str(n).strip())]
            except (ValueError, IndexError):
                continue
            results[s["id"]] = clean(raw)
    status = f"{len(results)} of {len(stories)} read in {calls} AI call(s)" + (f" with {used}" if used else "")
    if errors:
        status += f"; problem: {errors[0]}"
    return results, status
