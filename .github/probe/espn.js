const B = 'https://site.api.espn.com/apis/site/v2/sports/';
const H = { headers: { 'user-agent': 'BarnabaDaily/1.0 (personal news app)' } };
(async () => {
  for (const q of ['football/nfl/scoreboard', 'football/nfl/scoreboard?dates=20261218', 'football/nfl/scoreboard?dates=20261220', 'football/nfl/scoreboard?dates=20261218-20261225', 'football/nfl/scoreboard?dates=20261201-20261231',
    'football/college-football/scoreboard?groups=80&dates=20261219', 'football/college-football/scoreboard?groups=80&limit=200&dates=20261218-20261231', 'football/college-football/scoreboard?seasontype=3&groups=80&limit=200',
    'baseball/mlb/scoreboard', 'baseball/mlb/scoreboard?dates=20261218']) {
    const r = await fetch(B + q, H); const t = await r.text(); let n = '?', d = '';
    try { const j = JSON.parse(t); n = (j.events || []).length; d = (j.events || []).slice(0, 2).map((e) => e.date + ' ' + e.shortName).join(' | '); if (j.week) d += ' week ' + j.week.number; } catch { d = t.slice(0, 120); }
    console.log('Q', r.status, q, n, d);
  }
})();
