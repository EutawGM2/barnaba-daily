set -e
mkdir -p fx && cd fx
S=https://site.api.espn.com/apis/site/v2/sports
g(){ curl -s -m 60 -A "BarnabaDaily/1.0 (personal news app)" "$2" -o "$1"; echo "$1 $(wc -c < $1)"; }
g sum-nfl.json "$S/football/nfl/summary?event=401873128"
g sched-nfl-33.json "$S/football/nfl/teams/33/schedule"
g sched-mlb-1.json "$S/baseball/mlb/teams/1/schedule"
g sched-mlb-1-2027.json "$S/baseball/mlb/teams/1/schedule?season=2027"
g teams-nfl.json "$S/football/nfl/teams"
g teams-mlb.json "$S/baseball/mlb/teams"
g sb-nfl.json "$S/football/nfl/scoreboard"
g sb-nba.json "$S/basketball/nba/scoreboard"
g sb-ncaab.json "$S/basketball/mens-college-basketball/scoreboard?groups=50&limit=300"
g sb-ncaaf.json "$S/football/college-football/scoreboard?groups=80&limit=300&seasontype=3"
cd .. && python3 -u ingest/trends.py --dry-run --out fx --league nfl && python3 -u ingest/trends.py --dry-run --out fx --league nba && python3 -u ingest/trends.py --dry-run --out fx --league ncaab
tar czf fx.tgz fx && echo "B64START" && base64 -w0 fx.tgz && echo && echo "B64END"
