// Scores tab: ESPN's public scoreboards and box scores, passed straight through to the phone.
// The Worker only checks the request and streams ESPN's answer back (no parsing), so it stays far under
// the free plan's 10 ms of CPU however big a box score is. The phone turns it into the scores page.
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';
const UA = { 'user-agent': 'BarnabaDaily/1.0 (personal news app)' };

export const LEAGUES = {
  nfl: 'football/nfl',
  mlb: 'baseball/mlb',
  nba: 'basketball/nba',
  nhl: 'hockey/nhl',
  ncaaf: 'football/college-football',
  ncaab: 'basketball/mens-college-basketball',
};
// Competitions the US men's national team plays in (friendlies, Nations League, Gold Cup, World Cup and qualifying).
export const USMNT_LEAGUES = ['fifa.friendly', 'concacaf.nations.league', 'concacaf.gold', 'fifa.world', 'fifa.worldq.concacaf'];

const OK = {
  league: (v) => v in LEAGUES || (v.startsWith('soccer:') && USMNT_LEAGUES.includes(v.slice(7))),
  dates: (v) => /^\d{8}(-\d{8})?$/.test(v),
  event: (v) => /^\d{1,12}$/.test(v),
  groups: (v) => /^\d{1,3}$/.test(v),
  limit: (v) => /^\d{1,3}$/.test(v),
  team: (v) => /^\d{1,6}$/.test(v),
  week: (v) => /^\d{1,3}$/.test(v),
  seasontype: (v) => /^[1-4]$/.test(v),
  season: (v) => /^20\d\d$/.test(v),
};

// GET /api/sports/scoreboard?league=nfl[&dates=20261215][&week=14&seasontype=2][&groups=80][&limit=200]
// GET /api/sports/summary?league=nfl&event=401772000
// GET /api/sports/schedule?league=soccer:all&team=660  (one team's season, across competitions)
// GET /api/sports/schedule?league=mlb&team=1&season=2027  (next season, once it's out)
// GET /api/sports/teams?league=nfl  (every team, for matching the watchlist names to ESPN's ids)
export async function sportsProxy(url) {
  const kind = url.pathname.split('/')[3];
  if (!['scoreboard', 'summary', 'schedule', 'teams'].includes(kind)) return null;
  const p = url.searchParams;
  const league = p.get('league') || '';
  if (!OK.league(league) && !(kind === 'schedule' && league === 'soccer:all')) return bad('unknown_league');
  const path = league.startsWith('soccer:') ? `soccer/${league.slice(7)}` : LEAGUES[league];
  const q = new URLSearchParams();
  const keep = { summary: ['event'], scoreboard: ['dates', 'groups', 'limit', 'week', 'seasontype'], schedule: ['season', 'seasontype'], teams: ['limit'] }[kind];
  for (const k of keep) {
    const v = p.get(k);
    if (v == null) continue;
    if (!OK[k](v)) return bad(`bad_${k}`);
    q.set(k, v);
  }
  if (kind === 'summary' && !q.has('event')) return bad('bad_event');
  let where = `${path}/${kind}`;
  if (kind === 'schedule') {
    const team = p.get('team') || '';
    if (!OK.team(team)) return bad('bad_team');
    where = `${path}/teams/${team}/schedule`;
  }
  // A short shared cache, so refreshing every 30 seconds never hits ESPN more than about twice a minute.
  const live = kind === 'scoreboard' || !p.has('final');
  const res = await fetch(`${ESPN}/${where}?${q}`, { headers: UA, cf: { cacheTtl: kind === 'teams' ? 86400 : live ? 20 : 3600, cacheEverything: true } });
  return new Response(res.body, {
    status: res.ok ? 200 : 502,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function bad(error) {
  return new Response(JSON.stringify({ error }), { status: 400, headers: { 'content-type': 'application/json' } });
}
