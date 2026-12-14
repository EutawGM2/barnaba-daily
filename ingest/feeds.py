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


def gnews(query, tab, name, **extra):
    return {
        "name": name,
        "url": f"https://news.google.com/rss/search?q={quote_plus(query + ' when:2d')}&{GN}",
        "tab": tab,
        "google": True,
        **extra,
    }


FEEDS = [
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
    {"name": "Craft Brewing Business", "url": "https://www.craftbrewingbusiness.com/feed/", "tab": "trade", "source": "Craft Brewing Business"},
    {"name": "Brewers Association", "url": "https://www.brewersassociation.org/feed/", "tab": "trade", "source": "Brewers Association"},
    gnews('"craft beer" distribution OR distributor', "trade", "GN craft beer distribution", reason="Craft beer distribution news."),
    gnews('"RTD cocktails" OR "ready-to-drink cocktails" OR "canned cocktails"', "trade", "GN RTD cocktails", reason="RTD cocktail news."),
    gnews('"non-alcoholic beer" OR "N/A beer" OR "NA beer"', "trade", "GN N/A beer", reason="Non-alcoholic beer news."),
    gnews('TTB alcohol OR "Alcohol and Tobacco Tax and Trade Bureau"', "trade", "GN TTB", reason="TTB and federal alcohol rules."),
    gnews('(Maryland OR "District of Columbia" OR "Washington DC" OR Delaware) (alcohol OR liquor OR beer) (law OR bill OR regulation OR license)',
          "trade", "GN MD/DC/DE alcohol rules", reason="Alcohol rules in MD, DC and DE."),
    # Watchlist suppliers, brands and distributors are added from D1 at run time (see ingest.py).

    # ---------- New Openings (shown inside The Trade) ----------
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") (Baltimore OR Annapolis)', "trade",
          "GN openings Baltimore/Annapolis", section="openings", reason="New openings near Baltimore and Annapolis."),
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") ("Washington DC" OR "D.C.")', "trade",
          "GN openings DC", section="openings", reason="New openings in DC."),
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") (Wilmington OR Delaware)', "trade",
          "GN openings Delaware", section="openings", reason="New openings in Delaware."),

    # ---------- Sports Desk ----------
    {"name": "ESPN NFL", "url": "https://www.espn.com/espn/rss/nfl/news", "tab": "sports", "source": "ESPN"},
    {"name": "ESPN college football", "url": "https://www.espn.com/espn/rss/ncf/news", "tab": "sports", "source": "ESPN"},
    {"name": "ESPN college basketball", "url": "https://www.espn.com/espn/rss/ncb/news", "tab": "sports", "source": "ESPN"},
    {"name": "ESPN MLB", "url": "https://www.espn.com/espn/rss/mlb/news", "tab": "sports", "source": "ESPN"},
    {"name": "CBS Sports", "url": "https://www.cbssports.com/rss/headlines/", "tab": "sports", "source": "CBS Sports"},
    # Watchlist teams are added from D1 at run time.

    # ---------- Markets ----------
    {"name": "CNBC", "url": "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", "tab": "markets", "source": "CNBC"},
    {"name": "MarketWatch", "url": "https://feeds.content.dowjones.io/public/rss/mw_topstories", "tab": "markets", "source": "MarketWatch"},
    {"name": "Yahoo Finance", "url": "https://finance.yahoo.com/news/rssindex", "tab": "markets", "source": "Yahoo Finance"},
    {"name": "Federal Reserve", "url": "https://www.federalreserve.gov/feeds/press_all.xml", "tab": "markets", "source": "Federal Reserve",
     "reason": "A Federal Reserve press release."},
]

# Used when D1 can't be read (and seeded into D1 by migrations/0002).
DEFAULT_WATCHLISTS = {
    "nfl": ["Baltimore Ravens"],
    "mlb": ["Baltimore Orioles"],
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
