"""Feed list for Barnaba Daily.

Each feed: name (shown in logs), url, tab, and optional:
  source  - outlet name to show (otherwise taken from the feed or the link)
  top     - True if the feed is a "top stories" feed (used for the lead story)
  section - e.g. "openings" for the New Openings box in The Trade
  reason  - the "Why am I seeing this?" line
Google News search feeds are built by gnews() below.
"""
from urllib.parse import quote_plus

GN = "hl=en-US&gl=US&ceid=US:en"
ESPN = "https://site.api.espn.com/apis/site/v2/sports"


def gnews(query, tab, name, days=2, **extra):
    """Google News search feed. Niche searches look back further (days=7)."""
    return {
        "name": name,
        "url": f"https://news.google.com/rss/search?q={quote_plus(query + f' when:{days}d')}&{GN}",
        "max_age_days": max(days, 3),
        "every_hours": 6 if days >= 7 else None,  # slow-moving searches: every 6 hours
        "tab": tab,
        "google": True,
        **extra,
    }


# Chris's priority sources: shown first and marked "priority". The app only lists headlines and
# links out; anything behind a login opens on the outlet's own site.
PRIORITY_REASON = "One of your priority sources."

# A story from a general local outlet counts as an opening only if it matches both of these.
OPENING_WORDS = [
    r"\b(opens?|opening|opened|now open|debuts?|coming soon|grand opening|new location|soft open)\b",
    r"\b(restaurant|bar|brewery|brewpub|taproom|tavern|pub|cafe|café|bakery|pizzeria|eatery|kitchen|diner|"
    r"distillery|winery|wine bar|cocktail|food hall|beer garden|lounge|bistro|deli|taqueria|steakhouse)\b",
]


def site(name, url, tab, domain, section=None, days=2, **extra):
    """An outlet's own feed, falling back to its stories on Google News if the feed fails."""
    return {"name": name, "url": url, "tab": tab, "source": name, "section": section, "max_age_days": max(days, 3),
            "fallback": gnews(f"site:{domain}", tab, f"{name} via Google News", days=days, source=name, section=section),
            **extra}


def research(name, query, **extra):
    """Data & Research box on The Trade. Releases are infrequent, so look back a month."""
    return gnews(query, "trade", name, days=30, section="research", reason=f"New data or research ({name}).", **extra)


FEEDS = [
    # ---------- Priority sources ----------
    # AP blocks robot readers of its site, so read it through Google News.
    gnews("site:apnews.com", "world", "AP News", source="AP News", priority=True, top=True, reason=PRIORITY_REASON),
    {"name": "FanGraphs", "url": "https://blogs.fangraphs.com/feed/", "tab": "sports", "source": "FanGraphs",
     "priority": True, "reason": PRIORITY_REASON},
    {"name": "PFF", "url": "https://www.pff.com/feed", "tab": "sports", "source": "PFF", "priority": True, "reason": PRIORITY_REASON},
    # Subvertadown is mostly weekly rankings (a quick link on the Sports Desk); this catches any articles.
    gnews("site:subvertadown.com", "sports", "Subvertadown", days=7, source="Subvertadown", priority=True, reason=PRIORITY_REASON),

    # ---------- Nation & World ----------
    {"name": "NPR", "url": "https://feeds.npr.org/1001/rss.xml", "tab": "world", "source": "NPR", "top": True},
    {"name": "BBC News", "url": "https://feeds.bbci.co.uk/news/rss.xml", "tab": "world", "source": "BBC News", "top": True},
    {"name": "BBC World", "url": "https://feeds.bbci.co.uk/news/world/rss.xml", "tab": "world", "source": "BBC News"},
    {"name": "PBS NewsHour", "url": "https://www.pbs.org/newshour/feeds/rss/headlines", "tab": "world", "source": "PBS NewsHour"},
    {"name": "CBS News", "url": "https://www.cbsnews.com/latest/rss/main", "tab": "world", "source": "CBS News"},
    {"name": "ABC News", "url": "https://abcnews.go.com/abcnews/topstories", "tab": "world", "source": "ABC News", "top": True},
    {"name": "Axios", "url": "https://api.axios.com/feed/", "tab": "world", "source": "Axios"},
    {"name": "Google News top", "url": f"https://news.google.com/rss?{GN}", "tab": "world", "google": True, "top": True,
     "reason": "A top story on Google News."},
    {"name": "Google News US", "url": f"https://news.google.com/rss/headlines/section/topic/NATION?{GN}", "tab": "world", "google": True},
    {"name": "Google News world", "url": f"https://news.google.com/rss/headlines/section/topic/WORLD?{GN}", "tab": "world", "google": True},

    # ---------- The Trade ----------
    {"name": "Brewbound", "url": "https://www.brewbound.com/feeds/PressReleasesRss", "tab": "trade", "source": "Brewbound"},
    {"name": "BevNET", "url": "https://www.bevnet.com/feed", "tab": "trade", "source": "BevNET"},
    {"name": "Good Beer Hunting", "url": "http://goodbeerhunting.com/blog?format=rss", "tab": "trade", "source": "Good Beer Hunting"},
    # Craft Brewing Business retired its RSS feed; read it through Google News.
    gnews("site:craftbrewingbusiness.com", "trade", "Craft Brewing Business", days=7),
    site("Brewers Association", "https://www.brewersassociation.org/feed/", "trade", "brewersassociation.org", days=7),
    gnews('"craft beer" distribution OR distributor', "trade", "GN craft beer distribution", reason="Craft beer distribution news."),
    gnews('"RTD cocktails" OR "ready-to-drink cocktails" OR "canned cocktails"', "trade", "GN RTD cocktails", reason="RTD cocktail news."),
    gnews('"non-alcoholic beer" OR "N/A beer" OR "NA beer"', "trade", "GN N/A beer", days=7, reason="Non-alcoholic beer news."),
    gnews('TTB alcohol OR "Alcohol and Tobacco Tax and Trade Bureau"', "trade", "GN TTB", days=7, reason="TTB and federal alcohol rules."),
    gnews('(Maryland OR "District of Columbia" OR "Washington DC" OR Delaware) (alcohol OR liquor OR beer) (law OR bill OR regulation OR license)',
          "trade", "GN MD/DC/DE alcohol rules", reason="Alcohol rules in MD, DC and DE."),
    site("Shanken News Daily", "https://www.shankennewsdaily.com/index.php/feed/", "trade", "shankennewsdaily.com", days=7),
    site("VinePair", "https://vinepair.com/feed/", "trade", "vinepair.com"),
    site("The Spirits Business", "https://www.thespiritsbusiness.com/feed/", "trade", "thespiritsbusiness.com"),
    site("Beverage Industry", "https://www.bevindustry.com/rss/articles", "trade", "bevindustry.com", days=7),
    site("The Drinks Business", "https://www.thedrinksbusiness.com/feed/", "trade", "thedrinksbusiness.com"),
    site("Beverage Dynamics", "https://beveragedynamics.com/feed/", "trade", "beveragedynamics.com", days=7),

    # Data & Research box on The Trade
    research("IWSR", "site:theiwsr.com OR IWSR (alcohol OR spirits OR beer OR RTD)"),
    research("NIQ", "(NIQ OR NielsenIQ) (beer OR alcohol OR spirits OR wine OR RTD OR beverage)"),
    research("NBWA Beer Purchasers' Index", '"Beer Purchasers Index" OR "Beer Purchasers\' Index" OR site:nbwa.org'),
    research("Brewers Association data", '"Brewers Association" (production OR "market share" OR "brewery count" OR data OR report)'),
    research("Circana", "Circana (beer OR alcohol OR spirits OR wine OR beverage)"),
    research("CGA by NIQ", '"CGA by NIQ" OR site:cgastrategy.com OR "CGA" on-premise'),
    research("Distilled Spirits Council", '"Distilled Spirits Council" OR site:distilledspirits.org'),
    research("Beer Institute", '"Beer Institute" OR site:beerinstitute.org'),
    research("TTB", "site:ttb.gov"),
    research("Gallup", "Gallup (alcohol OR drinking OR drinkers)"),

    # Watchlist suppliers, brands and distributors are added from D1 at run time (see ingest.py).

    # ---------- New Openings (shown inside The Trade) ----------
    # Local food coverage, keeping only stories about a place opening.
    *[{"name": n, "url": u, "tab": "trade", "section": "openings", "source": n, "require": OPENING_WORDS, "max_age_days": 7,
       "reason": "A new opening near you."} for n, u in [
        ("The Baltimore Banner", "https://www.thebanner.com/arc/outboundfeeds/rss/?outputType=xml"),
        ("Baltimore Fishbowl", "https://baltimorefishbowl.com/feed/"),
        ("Baltimore Magazine", "https://www.baltimoremagazine.com/feed/"),
        ("Washingtonian", "https://www.washingtonian.com/feed/"),
        ("Eater DC", "https://dc.eater.com/rss/index.xml"),
    ]],
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") (Baltimore OR Annapolis)', "trade",
          "GN openings Baltimore/Annapolis", section="openings", reason="New openings near Baltimore and Annapolis."),
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") ("Washington DC" OR "D.C.")', "trade",
          "GN openings DC", section="openings", reason="New openings in DC."),
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") (Wilmington OR Delaware)', "trade",
          "GN openings Delaware", section="openings", reason="New openings in Delaware."),

    # ---------- Sports Desk ----------
    # Your teams, straight from team and fan sites (listed before Google News so their links win duplicates).
    {"name": "BaltimoreRavens.com", "url": "https://www.baltimoreravens.com/rss/news", "tab": "sports",
     "source": "BaltimoreRavens.com", "team": "Baltimore Ravens"},
    {"name": "Baltimore Beatdown", "url": "https://www.baltimorebeatdown.com/rss/index.xml", "tab": "sports",
     "source": "Baltimore Beatdown", "team": "Baltimore Ravens"},
    {"name": "MLB.com Orioles", "url": "https://www.mlb.com/orioles/feeds/news/rss.xml", "tab": "sports",
     "source": "MLB.com", "team": "Baltimore Orioles"},
    {"name": "Camden Chat", "url": "https://www.camdenchat.com/rss/index.xml", "tab": "sports",
     "source": "Camden Chat", "team": "Baltimore Orioles"},
    # Stars and Stripes FC covers all US soccer; USMNT stories are picked out by name.
    {"name": "Stars and Stripes FC", "url": "https://www.starsandstripesfc.com/rss/index.xml", "tab": "sports",
     "source": "Stars and Stripes FC"},
    {"name": "Baltimore Banner sports", "url": "https://www.thebanner.com/arc/outboundfeeds/rss/?outputType=xml",
     "tab": "sports", "source": "The Baltimore Banner", "require": [r"Ravens|Orioles|O's"]},
    # ESPN's RSS feeds turn robots away; its public news API (same one the scoreboard uses) works.
    {"name": "ESPN NFL", "url": f"{ESPN}/football/nfl/news?limit=30", "tab": "sports", "source": "ESPN", "espn": True,
     "fallback": gnews('site:espn.com NFL', "sports", 'ESPN NFL via Google News')},
    {"name": "ESPN college football", "url": f"{ESPN}/football/college-football/news?limit=30", "tab": "sports", "source": "ESPN", "espn": True,
     "fallback": gnews('site:espn.com "college football"', "sports", 'ESPN college football via Google News')},
    {"name": "ESPN college basketball", "url": f"{ESPN}/basketball/mens-college-basketball/news?limit=30", "tab": "sports", "source": "ESPN", "espn": True,
     "fallback": gnews('site:espn.com "college basketball"', "sports", 'ESPN college basketball via Google News')},
    {"name": "ESPN MLB", "url": f"{ESPN}/baseball/mlb/news?limit=30", "tab": "sports", "source": "ESPN", "espn": True,
     "fallback": gnews('site:espn.com MLB', "sports", 'ESPN MLB via Google News')},
    {"name": "CBS Sports", "url": "https://www.cbssports.com/rss/headlines/", "tab": "sports", "source": "CBS Sports"},
    # Watchlist teams are added from D1 at run time.

    # ---------- Markets ----------
    {"name": "CNBC", "url": "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", "tab": "markets", "source": "CNBC"},
    {"name": "MarketWatch", "url": "https://feeds.content.dowjones.io/public/rss/mw_topstories", "tab": "markets", "source": "MarketWatch"},
    # Yahoo Finance retired its RSS feed; read it through Google News.
    gnews("site:finance.yahoo.com", "markets", "Yahoo Finance"),
    {"name": "Federal Reserve", "url": "https://www.federalreserve.gov/feeds/press_all.xml", "tab": "markets", "source": "Federal Reserve",
     "reason": "A Federal Reserve press release."},
]

# ---------- Tech and Film ----------
FEEDS += [
    site("TechCrunch", "https://techcrunch.com/feed/", "tech", "techcrunch.com"),
    site("Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", "tech", "arstechnica.com"),
    {"name": "Techmeme", "url": "https://www.techmeme.com/feed.xml", "tab": "tech", "source": "Techmeme", "strip_credit": True,
     "reason": "One of the day's biggest tech stories (Techmeme)."},
    site("Engadget", "https://www.engadget.com/rss.xml", "tech", "engadget.com"),
    site("9to5Mac", "https://9to5mac.com/feed/", "tech", "9to5mac.com"),
    site("Tom's Hardware", "https://www.tomshardware.com/feeds/all", "tech", "tomshardware.com"),
    site("VentureBeat", "https://venturebeat.com/feed/", "tech", "venturebeat.com"),
    site("MacRumors", "https://feeds.macrumors.com/MacRumors-All", "tech", "macrumors.com"),
    # AI box on the Tech tab
    site("The Rundown AI", "https://www.therundown.ai/feed", "tech", "therundown.ai", section="ai", max_age_days=7),
    site("Ben's Bites", "https://www.bensbites.com/feed", "tech", "bensbites.com", section="ai", max_age_days=7),
    site("TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/", "tech", "techcrunch.com", section="ai"),
    {"name": "Hugging Face Papers", "url": "https://huggingface.co/api/daily_papers", "tab": "tech", "section": "ai",
     "hf_papers": True, "reason": "Today's notable AI research (Hugging Face Daily Papers)."},

    site("Deadline", "https://deadline.com/v/film/feed/", "film", "deadline.com"),
    site("IndieWire", "https://www.indiewire.com/feed/", "film", "indiewire.com"),
    site("The Film Stage", "https://thefilmstage.com/feed/", "film", "thefilmstage.com"),
    site("Dark Horizons", "https://www.darkhorizons.com/feed/", "film", "darkhorizons.com"),
    site("SlashFilm", "https://www.slashfilm.com/feed/", "film", "slashfilm.com"),
    site("The Playlist", "https://theplaylist.net/feed/", "film", "theplaylist.net"),
    site("FirstShowing", "https://www.firstshowing.net/feed/", "film", "firstshowing.net"),
    site("RogerEbert.com", "https://www.rogerebert.com/feed", "film", "rogerebert.com"),
    site("ScreenCrush", "https://screencrush.com/feed/", "film", "screencrush.com"),
    gnews('"box office" weekend', "film", "Box office", reason="Box office results."),
    # What's Streaming box on the Film tab
    site("What's on Netflix", "https://www.whats-on-netflix.com/feed/", "film", "whats-on-netflix.com", section="streaming"),
    site("Letterboxd Journal", "https://letterboxd.com/journal/rss/", "film", "letterboxd.com/journal", section="streaming"),
]

# Watchlist teams: how to search for them and the words that mark a story as being about them.
# A story counts if its headline or summary contains the team's name or one of these words.
TEAMS = {
    "Baltimore Ravens": {"short": "the Ravens", "query": '"Baltimore Ravens"', "words": ["Ravens"]},
    "Baltimore Orioles": {"short": "the Orioles", "query": '"Baltimore Orioles"', "words": ["Orioles", "O's"]},
    "USMNT": {"short": "the USMNT", "query": '"USMNT" OR "U.S. men\'s national team" OR "US men\'s national team"',
              "words": ["USMNT", "U.S. men's national team", "US men's national team", "USA men's national team",
                        "U.S. men's soccer", "US men's soccer"]},
}


# Used when D1 can't be read (and seeded into D1 by migrations/0002).
DEFAULT_WATCHLISTS = {
    "nfl": ["Baltimore Ravens"],
    "mlb": ["Baltimore Orioles"],
    "soccer": ["USMNT"],
    "holding": ["VOO", "VXUS", "VTI"],
    "supplier": ["Owl's Brew", "Social Hour Cocktails", "Oxbow", "Twelve Percent", "Calvert Beer", "Soul Mega",
                 "Good Time N/A", "Fat Orange Cat", "Notch", "Hudson North", "Zolo"],
    "distributor": ["Otherside Beverage", "Premium Distributors", "Chesapeake Beverage", "Bond Distributing"],
}

# Big chains to drop from New Openings (the AI filter replaces this in Phase 2).
CHAINS = [
    "starbucks", "mcdonald", "chipotle", "chick-fil-a", "taco bell", "wendy's", "burger king", "panera", "dunkin",
    "sweetgreen", "cava", "wingstop", "five guys", "popeyes", "domino", "pizza hut", "applebee", "olive garden",
    "texas roadhouse", "outback", "chili's", "buffalo wild wings", "raising cane", "shake shack", "jersey mike",
    "subway", "panda express", "dutch bros", "crumbl", "first watch", "cracker barrel", "red robin", "ihop",
    "denny's", "waffle house", "kfc", "arby's", "sonic drive", "jimmy john", "firehouse subs", "qdoba",
    "potbelly", "tropical smoothie", "smoothie king", "7-eleven", "wawa", "sheetz", "royal farms", "walmart", "target",
]

# Never show Fox News (Fox Business and Fox Sports are fine).
BLOCKED_DOMAINS = ["foxnews.com"]
BLOCKED_SOURCES = ["fox news"]
