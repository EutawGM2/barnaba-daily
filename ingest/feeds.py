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
        # The date limit goes first: at the end, Google ignores it for some longer searches.
        "url": f"https://news.google.com/rss/search?q={quote_plus(f'when:{days}d ' + query)}&{GN}",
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
    gnews('(restaurant OR bar OR brewery OR taproom) (opening OR "now open" OR "opens") ("Washington DC" OR "DC")', "trade",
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
    site("Birds Watcher", "https://birdswatcher.com/feed/", "sports", "birdswatcher.com", days=3, team="Baltimore Orioles"),
    # Roch Kubatko's "School of Roch" blog at MASN (Chris asked for it by name). MASN's own site isn't
    # reachable from the build machine to confirm a feed, so read MASN's Orioles stories through Google News.
    gnews('site:masnsports.com (Kubatko OR Orioles)', "sports", "MASN Orioles (Roch Kubatko)", days=3,
          source="MASN", team="Baltimore Orioles"),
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
    site("The Ringer", "https://www.theringer.com/rss/index.xml", "sports", "theringer.com", days=3),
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
    site("Tom's Guide", "https://www.tomsguide.com/feeds/all", "tech", "tomsguide.com"),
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

# ---------- Local: Severna Park & Maryland ----------
# Sites that turn robot readers away (Eye On Annapolis, the Capital Gazette, the Severna Park Voice) are read
# through Google News: headlines only, linking out to the outlet.
NEAR_HOME = r"\b(Severna Park|Arnold|Millersville|Pasadena|Broadneck|Benfield|Magothy|Lake Shore|Cape St\.? Claire|Glen Burnie)\b"
NEAR_REASON = "Near home."
LOCAL = "local"
FEEDS += [
    {"name": "Patch Severna Park", "url": "https://patch.com/feeds/aol/maryland/severnapark", "tab": LOCAL, "source": "Patch"},
    {"name": "Patch Baltimore", "url": "https://patch.com/feeds/aol/maryland/baltimore", "tab": LOCAL, "source": "Patch"},
    {"name": "Baltimore Banner local", "url": "https://www.thebanner.com/arc/outboundfeeds/rss/?outputType=xml", "tab": LOCAL,
     "source": "The Baltimore Banner", "exclude": [r"Ravens|Orioles|O's|Terps"]},
    {"name": "WBAL-TV", "url": "https://www.wbaltv.com/topstories-rss", "tab": LOCAL, "source": "WBAL-TV"},
    {"name": "WJZ", "url": "https://www.cbsnews.com/baltimore/latest/rss/main", "tab": LOCAL, "source": "WJZ", "exclude": [r"Ravens|Orioles"]},
    {"name": "WMAR", "url": "https://www.wmar2news.com/index.rss", "tab": LOCAL, "source": "WMAR-2"},
    site("Baltimore Fishbowl", "https://baltimorefishbowl.com/feed/", LOCAL, "baltimorefishbowl.com"),
    site("Maryland Matters", "https://marylandmatters.org/feed/", LOCAL, "marylandmatters.org"),
    {"name": "City of Annapolis", "url": "https://www.annapolis.gov/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml", "tab": LOCAL,
     "source": "City of Annapolis", "max_age_days": 7, "reason": "News from the City of Annapolis."},
    {"name": "Anne Arundel County", "url": "https://www.aacounty.org/rss.xml", "tab": LOCAL, "source": "Anne Arundel County",
     "max_age_days": 7, "reason": "News from Anne Arundel County government."},
    gnews("site:eyeonannapolis.net", LOCAL, "Eye On Annapolis", days=3, source="Eye On Annapolis"),
    gnews("site:severnaparkvoice.com", LOCAL, "Severna Park Voice", days=14, source="Severna Park Voice"),
    gnews("site:capitalgazette.com", LOCAL, "Capital Gazette", days=3, source="Capital Gazette"),
    gnews('"Severna Park"', LOCAL, "GN Severna Park", days=3),
    gnews('"Arnold, Md" OR "Arnold, Maryland" OR Broadneck', LOCAL, "GN Arnold", days=7),
    gnews('"Millersville, Md" OR "Millersville, Maryland" OR "Kinder Farm"', LOCAL, "GN Millersville", days=7),
    gnews('"Pasadena, Md" OR "Pasadena, Maryland" OR "Mountain Road" Pasadena', LOCAL, "GN Pasadena", days=7),
    # County Government box: the County Council, county laws and public meetings (the meeting calendar and bills
    # themselves come from the Council's pages; see civic.py).
    gnews('"Anne Arundel County Council" OR "Anne Arundel County Executive" OR "Anne Arundel" budget OR "property tax"',
          LOCAL, "GN county government", days=3, section="civic", reason="Anne Arundel County government."),
    gnews('"Anne Arundel" (bill OR legislation OR ordinance OR "new law" OR "public hearing" OR "town hall" OR "community meeting")',
          LOCAL, "GN county laws and meetings", days=7, section="civic", reason="A county law or public meeting."),
    gnews('"Anne Arundel" ("planning and zoning" OR "board of appeals" OR rezoning OR "region plan" OR "comprehensive plan" OR "critical area")',
          LOCAL, "GN county zoning", days=14, section="civic", reason="Zoning and planning in Anne Arundel County."),
    gnews('"Anne Arundel" ("General Assembly" OR "county delegation" OR Annapolis lawmakers) bill', LOCAL,
          "GN county delegation", days=7, section="civic", reason="State lawmakers and bills affecting Anne Arundel."),
    gnews('"Anne Arundel" police OR fire OR crash', LOCAL, "GN county public safety", days=2),
    gnews('"Anne Arundel" OR Annapolis road closure OR "lane closure" OR SHA OR "Route 2" OR "Route 50" OR "Ritchie Highway"',
          LOCAL, "GN roads", days=3),
    gnews('"Anne Arundel" OR Annapolis OR "Severna Park" opens OR opening OR closing OR closes restaurant OR store OR business',
          LOCAL, "GN openings and closings", days=7),
    gnews('"Anne Arundel" OR Annapolis development OR construction OR rezoning OR "data center"', LOCAL, "GN development", days=7),
    gnews('"Anne Arundel" OR "Severna Park" youth sports OR "rec league" OR "little league" OR "high school" playoffs',
          LOCAL, "GN youth sports", days=7),
    # Schools box
    gnews('AACPS OR "Anne Arundel County Public Schools"', LOCAL, "GN AACPS", days=3, section="schools"),
    gnews('AACPS calendar OR "snow day" OR "delayed opening" OR "early dismissal" OR "school year" Anne Arundel', LOCAL,
          "GN AACPS calendar", days=7, section="schools", reason="Anne Arundel school calendar news."),
    gnews('"Benfield Elementary" OR "Severna Park Middle" OR "Severna Park High" OR "Severna Park Elementary" OR '
          '"Folger McKinsey" OR "Oak Hill Elementary" OR "Jones Elementary" Severna', LOCAL, "GN Benfield and feeders",
          days=30, section="schools", priority=True, reason="About Benfield or its feeder schools."),
    # Bay & outdoors box
    site("Chesapeake Bay Magazine", "https://chesapeakebaymagazine.com/feed/", LOCAL, "chesapeakebaymagazine.com",
         section="bay", days=7),
    gnews("site:bayjournal.com", LOCAL, "Bay Journal", days=7, source="Bay Journal", section="bay"),
    gnews('"Chesapeake Bay" OR "Severn River" OR "Magothy River" OR "Quiet Waters" OR "Downs Park" OR "Anne Arundel" parks',
          LOCAL, "GN bay and parks", days=7, section="bay"),
]

# ---------- Sports Desk boxes ----------
INTEL, BIZ = "intel", "business"
FEEDS += [
    {"name": "RotoWire NFL", "url": "https://www.rotowire.com/rss/news.php?sport=NFL", "tab": "sports", "section": INTEL,
     "source": "RotoWire", "reason": "Injury and lineup news (RotoWire)."},
    site("VSiN", "https://vsin.com/feed/", "sports", "vsin.com", section=INTEL),
    site("Unexpected Points", "https://www.unexpectedpoints.com/feed", "sports", "unexpectedpoints.com", section=INTEL, days=7),
    site("Open Source Football", "https://www.opensourcefootball.com/index.xml", "sports", "opensourcefootball.com",
         section=INTEL, days=30, reason="New public data and analysis (Open Source Football)."),
    gnews('Ravens OR Orioles injury report OR inactives OR "lineup" OR "depth chart"', "sports", "GN team injuries and lineups",
          days=2, section=INTEL),
    gnews('"depth chart" OR "starting lineup" change NFL OR MLB', "sports", "GN depth charts", days=2, section=INTEL),
    gnews('"offensive coordinator" OR "defensive coordinator" OR "play-caller" OR scheme hired OR fired OR change',
          "sports", "GN coaching and scheme", days=3, section=INTEL),
    gnews('"line movement" OR "sharp money" OR "odds shift" OR "implied probability"', "sports", "GN betting markets",
          days=2, section=INTEL),
    gnews('"sports analytics" OR "advanced stats" OR "expected points" OR "win probability" research OR model',
          "sports", "GN analytics research", days=7, section=INTEL),
    gnews('"short week" OR "back-to-back" OR "rest advantage" OR "travel" fatigue NFL OR NBA OR MLB', "sports",
          "GN schedule and fatigue", days=3, section=INTEL),
    site("Sportico", "https://www.sportico.com/feed/", "sports", "sportico.com", section=BIZ),
    site("Front Office Sports", "https://frontofficesports.com/feed/", "sports", "frontofficesports.com", section=BIZ),
    site("Boardroom", "https://boardroom.tv/feed/", "sports", "boardroom.tv", section=BIZ),
    site("Extra Points", "https://www.extrapointsmb.com/feed", "sports", "extrapointsmb.com", section=BIZ, days=7,
         reason="College athletics business (Extra Points)."),
    gnews('"franchise valuation" OR "team valuation" OR "most valuable teams" OR "team sale" OR "ownership stake"',
          "sports", "GN valuations and ownership", days=7, section=BIZ),
    gnews('"media rights" OR "broadcast rights" OR "streaming rights" sports', "sports", "GN media rights", days=3, section=BIZ),
    gnews('"sports tech" OR "sports technology" startup OR raises OR funding', "sports", "GN sports tech", days=7, section=BIZ),
    gnews('"salary cap" OR "contract structure" OR "void years" OR "luxury tax" OR "cap space"', "sports", "GN cap and contracts",
          days=3, section=BIZ),
    gnews('NIL OR "revenue sharing" OR "House settlement" college athletes', "sports", "GN NIL", days=3, section=BIZ),
    gnews('"Under Armour" OR Nike OR Adidas innovation OR technology OR "sports equipment"', "sports", "GN apparel and gear",
          days=7, section=BIZ),
    gnews('"sports industry" jobs OR careers OR hiring OR internship', "sports", "GN sports careers", days=14, section=BIZ),
]

# ---------- Film: more trade and craft sources ----------
FEEDS += [
    site("Variety", "https://variety.com/v/film/feed/", "film", "variety.com"),
    site("The Hollywood Reporter", "https://www.hollywoodreporter.com/c/movies/feed/", "film", "hollywoodreporter.com"),
    site("Collider", "https://collider.com/feed/", "film", "collider.com"),
    site("Filmmaker Magazine", "https://filmmakermagazine.com/feed/", "film", "filmmakermagazine.com", days=7),
    site("No Film School", "https://nofilmschool.com/rss.xml", "film", "nofilmschool.com"),
    site("Gold Derby", "https://www.goldderby.com/feed/", "film", "goldderby.com"),
    gnews('"official trailer" movie OR film', "film", "GN trailers", reason="A new official trailer."),
    gnews('movie OR film "release date" moved OR delayed OR "pushed back" OR "new date" OR "dated"', "film", "GN release dates",
          days=3),
    gnews('Netflix OR "Prime Video" OR "Disney+" OR "HBO Max" OR Peacock subscribers OR deal OR acquisition OR strategy',
          "film", "GN streaming business", days=3, section="streaming"),
]

# ---------- The Trade: market watch for MD, DC and DE, and supplier opportunities ----------
# Market watch (section "market") feeds the dashboard's Market Intelligence and Risk Monitor; opportunity searches
# (section "opps") feed the Opportunities page. The AI sorts and scores them (see trade_desk.py).
# Google ignores the date limit when a search includes "D.C." (with periods), so these say "Washington DC".
MKT = '(Maryland OR Baltimore OR Annapolis OR "Washington DC" OR Delaware OR Wilmington OR Rehoboth)'
MID = '(Maryland OR Virginia OR Pennsylvania OR Delaware OR "New Jersey" OR "Washington DC" OR "Mid-Atlantic" OR "West Virginia")'
BEV = '(beer OR brewery OR seltzer OR cocktail OR "non-alcoholic" OR cider OR spirits OR RTD)'


def market(query, name, days=3, **extra):
    return gnews(query, "trade", name, days=days, section="market", every_hours=2 if days < 7 else 6,
                 reason="Market watch: MD, DC and DE.", **extra)


def opp(query, name, days=7, **extra):
    return gnews(query, "trade", name, days=days, section="opps", reason="A possible supplier opportunity.", **extra)


FEEDS += [
    market(f'("liquor license" OR "alcohol license" OR "beer and wine license") (application OR transfer OR hearing OR approved) {MKT}', "GN mkt licenses"),
    market(f'("liquor board" OR "board of license commissioners" OR "alcoholic beverage" board) (agenda OR hearing OR approves OR denies) {MKT}', "GN mkt liquor boards", days=7),
    market(f'(brewery OR taproom OR brewpub) (opening OR expansion OR closing OR closes OR new OR anniversary) {MKT}', "GN mkt breweries"),
    market(f'(restaurant OR bar OR tavern) (closing OR closed OR "last day" OR "shutting down") {MKT}', "GN mkt closures"),
    market(f'(bar OR restaurant OR brewery OR "liquor store") ("new owner" OR "new ownership" OR "has been sold" OR acquired OR "changes hands") {MKT}', "GN mkt ownership", days=7),
    market(f'(grocery OR supermarket OR "convenience store" OR Wegmans OR "Total Wine" OR Sheetz OR Wawa OR "Royal Farms" OR Aldi OR "Harris Teeter") (opening OR "new store" OR expansion OR "breaks ground") {MKT}', "GN mkt retail", days=7),
    market(f'(apartments OR "mixed-use" OR "town center") (approved OR "breaks ground" OR opening OR proposed) (Baltimore OR Annapolis OR "Anne Arundel" OR Howard OR "Prince George\'s" OR Montgomery OR "Washington DC" OR Wilmington)', "GN mkt development", days=7),
    market(f'hotel (opening OR opens OR "will open" OR "breaks ground") {MKT}', "GN mkt hotels", days=7),
    market(f'("concert venue" OR amphitheater OR arena OR "music venue" OR "entertainment venue" OR "food hall") (opening OR new OR plans) {MKT}', "GN mkt venues", days=7),
    market('("M&T Bank Stadium" OR "Camden Yards" OR "Nationals Park" OR "Capital One Arena" OR "Audi Field" OR "Northwest Stadium" OR "CFG Bank Arena") (concessions OR beer OR vendor OR menu)', "GN mkt stadiums", days=7),
    market(f'("beer festival" OR "beer fest" OR "brew fest" OR "wine festival" OR "craft beer week") {MKT}', "GN mkt festivals", days=14),
    market(f'(tourism OR visitors) (record OR forecast OR projections OR expected OR spending) {MKT}', "GN mkt tourism", days=14),
    market('(Preakness OR "Army-Navy" OR "World Cup" OR "Sail Baltimore" OR "Fleet Week" OR "Commanders" OR "Final Four" OR "All-Star") (Baltimore OR Annapolis OR "Washington DC") crowd OR visitors OR economic', "GN mkt big events", days=7),
    market('(beer OR wine OR alcohol) (distribution OR "franchise law" OR "three-tier" OR delivery OR "self-distribution" OR "chain store") (bill OR law OR regulation OR legislature) (Maryland OR Delaware OR "DC Council")', "GN mkt distribution law", days=7),

    opp(f'{BEV} ("expands distribution" OR "expanding distribution" OR "now available in" OR "launches in" OR "enters") {MID}', "GN opps Mid-Atlantic"),
    opp(f'("seeking distribution" OR "looking for distributors" OR "seeking distributors" OR "distributor partners" OR "open territories") {BEV}', "GN opps seeking", days=14),
    opp(f'("new distributor" OR "switches distributors" OR "distribution agreement" OR "signs with" OR "new wholesaler" OR "distribution partnership") {BEV}', "GN opps distributor changes"),
    opp(f'("out of stock" OR shortage OR "supply issues" OR "can\'t keep up" OR "sold out") {BEV} brand', "GN opps availability", days=14),
    opp(f'("fastest-growing" OR "top-selling" OR "sales growth" OR "dollar sales" OR Circana OR NIQ OR "velocity") {BEV} brand', "GN opps performance", days=14),
    opp('("U.S. launch" OR "enters the U.S." OR "US market" OR "American market" OR "launches in the US") (beer OR lager OR spirits OR "non-alcoholic" OR sake OR soju OR cider OR RTD)', "GN opps imports", days=14),
    opp(f'("Total Wine" OR Wegmans OR Kroger OR Target OR Costco OR "Whole Foods" OR Walmart OR Giant OR Safeway OR "7-Eleven") (rollout OR "now available" OR placement OR authorization OR "national distribution") {BEV}', "GN opps chain authorizations", days=14),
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
