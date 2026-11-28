'use strict';
const path = require('path');
const fs = require('fs');

// Chargement minimal d'un fichier .env (sans dépendance)
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const num = (v, d) => (v !== undefined && v !== '' && !isNaN(+v) ? +v : d);

// Compétitions disponibles. V1 : Ligue 1 seule activée par défaut.
// Ajouter les autres via LEAGUES=ligue1,ligue2,epl,...
const ALL_LEAGUES = {
  ligue1: { key: 'ligue1', name: 'Ligue 1', afId: 61, oddsKey: 'soccer_france_ligue_one' },
  ligue2: { key: 'ligue2', name: 'Ligue 2', afId: 62, oddsKey: 'soccer_france_ligue_two' },
  epl: { key: 'epl', name: 'Premier League', afId: 39, oddsKey: 'soccer_epl' },
  laliga: { key: 'laliga', name: 'LaLiga', afId: 140, oddsKey: 'soccer_spain_la_liga' },
  seriea: { key: 'seriea', name: 'Serie A', afId: 135, oddsKey: 'soccer_italy_serie_a' },
  bundesliga: { key: 'bundesliga', name: 'Bundesliga', afId: 78, oddsKey: 'soccer_germany_bundesliga' },
  ucl: { key: 'ucl', name: 'Ligue des champions', afId: 2, oddsKey: 'soccer_uefa_champs_league' },
  uel: { key: 'uel', name: 'Ligue Europa', afId: 3, oddsKey: 'soccer_uefa_europa_league' },
};

const leagueKeys = (process.env.LEAGUES || 'ligue1').split(',').map(s => s.trim()).filter(k => ALL_LEAGUES[k]);

module.exports = {
  port: num(process.env.PORT, 3000),
  password: process.env.APP_PASSWORD || '',
  sessionSecret: process.env.SESSION_SECRET || '',
  apiFootballKey: process.env.API_FOOTBALL_KEY || '',
  oddsApiKey: process.env.ODDS_API_KEY || '',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data')),
  bookmakers: (process.env.BOOKMAKERS || 'winamax_fr,unibet_fr,betclic_fr,pmu_fr,netbet_fr').split(',').map(s => s.trim()).filter(Boolean),
  // Marchés demandés sur la fiche match (endpoint /events/{id}/odds : coût = nb de marchés RENVOYÉS)
  eventMarkets: (process.env.ODDS_EVENT_MARKETS || 'h2h,totals,btts,draw_no_bet,double_chance,spreads,alternate_totals,team_totals').split(',').map(s => s.trim()).filter(Boolean),
  ttl: {
    // en minutes
    oddsList: num(process.env.ODDS_LIST_TTL_MIN, 180),
    oddsEvent: num(process.env.ODDS_EVENT_TTL_MIN, 180),
    fixtures: num(process.env.FIXTURES_TTL_MIN, 60),
    standings: num(process.env.STANDINGS_TTL_MIN, 360),
    teamLast: num(process.env.TEAM_LAST_TTL_MIN, 360),
    h2h: num(process.env.H2H_TTL_MIN, 1440),
    injuries: num(process.env.INJURIES_TTL_MIN, 180),
    lineupsPoll: num(process.env.LINEUPS_POLL_MIN, 5),
  },
  timezone: 'Europe/Paris',
  leagues: leagueKeys.map(k => ALL_LEAGUES[k]),
  allLeagues: ALL_LEAGUES,
  pushContact: process.env.PUSH_CONTACT || 'mailto:admin@localhost',
  scheduler: process.env.SCHEDULER !== 'off',
};
