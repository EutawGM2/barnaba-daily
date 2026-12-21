"""Topic tagging (Phase 3). The AI gives each new story one to three topic tags from a fixed list per tab.

The app learns which topics Chris reads, so the list is fixed and short: free-form tags would never repeat.
A story that does not belong in its tab at all (for example a cooking piece in the Data & Research box) gets
the tag "off-topic", and the app keeps it out of the boxes.
"""
from __future__ import annotations

import json
import os

from ai import AIError, generate_json

TAGS = {
    "sports": ["ravens", "orioles", "usmnt", "nfl", "mlb", "college football", "college basketball", "soccer",
               "nba", "nhl", "golf", "betting", "fantasy", "injuries", "trades & signings", "other sports",
               "lineups & depth charts", "coaching & scheme", "analytics", "player usage", "schedule & fatigue",
               "datasets & research", "betting markets", "valuations & ownership", "media rights", "sports tech",
               "contracts & cap", "nil & college business", "apparel & gear", "sports careers"],
    "film": ["casting", "directors", "upcoming productions", "trailers", "release dates", "box office",
             "streaming business", "studio business", "awards season", "festivals & indie", "filmmaker interviews",
             "behind the scenes"],
    "tech": ["ai", "apple", "chips & hardware", "startups & funding", "big tech", "gadgets", "security", "science",
             "software", "policy"],
    "markets": ["stocks", "fed & rates", "earnings", "etfs & investing", "economy", "oil & energy", "crypto",
                "international markets", "personal finance", "deals"],
    "trade": ["beer", "craft beer", "n/a beer", "rtd & seltzer", "spirits", "wine", "distribution", "m&a",
              "regulation", "retail", "on-premise", "openings", "research & data", "watchlist brands"],
    "local": ["new businesses", "closures", "development", "roads & transit", "schools", "school calendar",
              "youth sports", "parks & recreation", "community events", "public safety", "bay & environment",
              "taxes & budget", "local government", "real estate"],
    "world": ["politics", "congress", "white house", "courts", "international", "conflict", "economy", "crime",
              "health", "science", "weather & climate", "maryland & dc", "immigration", "education"],
}
OFF = "off-topic"
BOX_NAMES = {
    "intel": "Sports Intelligence: injuries and lineups, depth charts, coaching and scheme changes, advanced stats, "
             "player usage, schedule and fatigue, new public datasets, analytics research, statistical anomalies, "
             "betting-market moves and probabilities",
    "business": "Sports Business: franchise valuations, media rights, sports tech startups, salary caps and contracts, "
                "NIL and college athletics money, team ownership, apparel and equipment innovation, careers in sports",
    "schools": "Anne Arundel County public schools, their calendar, and Benfield Elementary and its feeder schools",
    "civic": "Anne Arundel County government: the County Council and County Executive, county bills and laws, "
             "public hearings and community meetings, zoning and planning, the county budget, and state laws from "
             "the General Assembly that affect Anne Arundel County. Stories from other counties are off-topic",
    "bay": "The Chesapeake Bay, local rivers, the environment, and parks and recreation in Anne Arundel County",
    "streaming": "The streaming business: services, subscribers, deals, strategy and what is coming to streaming",
    "market": "Market watch for a beer distributor in Maryland, DC and Delaware: liquor licenses and liquor board "
              "actions, bar, restaurant, brewery and taproom openings, closings and ownership changes, grocery and "
              "convenience store openings, apartment and mixed-use projects, hotels, venues, stadium concessions, "
              "festivals, big events, tourism and local alcohol laws. Stories from other regions are off-topic",
    "opps": "Possible new suppliers for a beer and beverage-alcohol distributor: brands expanding distribution or "
            "seeking distributors, changing distributors, short on supply, showing strong sales, entering the US, "
            "or winning chain placements. Stories that are not about a drinks brand's distribution or sales are off-topic",
}
TAB_NAMES = {"sports": "Sports", "local": "Local news for Severna Park, Arnold, Millersville, Pasadena, Annapolis, "
             "Anne Arundel County, Baltimore and Maryland. Stories about other states, national politics, obituaries, "
             "lottery wins, or game schedules and score pages are off-topic",
             "film": "Film, with this focus only: casting, directors, upcoming productions, official trailers, release "
             "date changes, box office, the streaming business, studio deals and decisions, awards season, festivals and "
             "independent film, filmmaker interviews and behind-the-scenes features. TV episode recaps, reality TV, music, "
             "celebrity gossip, reviews and lists of what to binge are off-topic", "tech": "Tech", "markets": "Markets & investing",
             "trade": "Beer & beverage-alcohol trade (a beer distributor's view)", "world": "US & world news"}
BATCH = 40            # stories per AI call
MAX_CALLS = int(os.environ.get("TAG_MAX_CALLS", "6"))
# A small, fast model is plenty for tagging and keeps the main model's free quota for the briefing.
TAG_MODELS = [m for m in [os.environ.get("GEMINI_TAG_MODEL"), "gemini-flash-lite-latest", "gemini-2.5-flash-lite",
                          "gemini-flash-latest"] if m]
TAG_CLAUDE_MODEL = os.environ.get("CLAUDE_TAG_MODEL") or "claude-haiku-5-5"

SYSTEM = (
    "You sort news stories into topics for a personal news app. For each story, choose 1 to 3 tags, using ONLY "
    "the tags listed for that story's tab, most fitting first. If a story clearly does not belong in its tab or "
    "box at all (wrong subject, an ad, a recipe, a job post, a page that is not news), answer with just "
    f'["{OFF}"]. Reply with JSON: {{"tags": {{"<n>": ["tag", ...], ...}}}} covering every story number n.'
)


def _prompt(batch: list[dict]) -> str:
    tabs = sorted({s["tab"] for s in batch})
    lines = ["Allowed tags by tab:"]
    for t in tabs:
        lines.append(f"- {t} ({TAB_NAMES.get(t, t)}): {', '.join(TAGS.get(t, []))}")
    boxes = sorted({s["section"] for s in batch if s.get("section") in BOX_NAMES})
    if boxes:
        lines.append("Boxes (a story in a box must fit that box's subject too, or it is off-topic):")
        lines += [f"- {b}: {BOX_NAMES[b]}" for b in boxes]
    lines.append("\nStories:")
    for n, s in enumerate(batch):
        box = f", box: {s['section']}" if s.get("section") else ""
        summary = (s.get("summary") or "")[:160]
        lines.append(json.dumps({"n": n, "tab": s["tab"] + box, "outlet": s.get("source") or "",
                                 "title": s["title"], "summary": summary}, ensure_ascii=False))
    return "\n".join(lines)


def clean(tab: str, raw) -> str | None:
    if not isinstance(raw, list):
        return None
    allowed = set(TAGS.get(tab, [])) | {OFF}
    out = []
    for t in raw:
        t = str(t).strip().lower()
        if t in allowed and t not in out:
            out.append(t)
    if OFF in out:
        return OFF
    return ",".join(out[:3]) or None


def tag_stories(stories: list[dict]) -> tuple[dict[str, str], str]:
    """Returns ({story id: "tag1,tag2"}, a short status line)."""
    results: dict[str, str] = {}
    calls, used, errors = 0, "", []
    for i in range(0, len(stories), BATCH):
        if calls >= MAX_CALLS:
            break
        batch = stories[i:i + BATCH]
        calls += 1
        try:
            data, used = generate_json(SYSTEM, _prompt(batch), models=TAG_MODELS, tries=2,
                                       claude_model=TAG_CLAUDE_MODEL)
        except AIError as ex:
            errors.append(str(ex)[:200])
            break  # the AI is unavailable: try again next run
        got = data.get("tags") if isinstance(data, dict) else None
        if not isinstance(got, dict):
            errors.append("answer had no tags")
            continue
        by_n = {str(n): s for n, s in enumerate(batch)}
        for n, raw in got.items():
            s = by_n.get(str(n).strip())
            if s:
                t = clean(s["tab"], raw)
                if t:
                    results[s["id"]] = t
    status = f"{len(results)} of {len(stories)} tagged in {calls} AI call(s)" + (f" with {used}" if used else "")
    if errors:
        status += f"; problem: {errors[0]}"
    return results, status
