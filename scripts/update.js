'use strict';
// Mise à jour des données — exécuté gratuitement par GitHub Actions toutes les 2 h.
// Sources : football-data.org (matchs, classements, face-à-face) + The Odds API (cotes).
// Aucune donnée inventée : en cas d'échec, l'ancienne donnée est conservée et l'erreur est affichée.
const fs = require('fs');
const path = require('path');
const model = require('./lib/model');
const odds = require('./lib/odds');

const FD_KEY = process.env.FOOTBALL_DATA_KEY || '';
const ODDS_KEY = process.env.ODDS_API_KEY || '';
const OUT = path.join(__dirname, '..', 'docs', 'data');
const BOOKMAKERS = (process.env.BOOKMAKERS || 'winamax_fr,unibet_fr,betclic_fr,pmu_fr,netbet_fr');
const EVENT_MARKETS = (process.env.ODDS_EVENT_MARKETS || 'h2h,totals,btts,double_chance,draw_no_bet');
const ODDS_LIST_HOURS = +(process.env.ODDS_LIST_HOURS || 8);
const ODDS_EVENT_WINDOW_H = +(process.env.ODDS_EVENT_WINDOW_H || 24);
const ODDS_MIN_CREDITS = +(process.env.ODDS_MIN_CREDITS || 30);

const ALL = {
  FL1: { code: 'FL1', key: 'ligue1', name: 'Ligue 1', oddsKey: 'soccer_france_ligue_one' },
  PL: { code: 'PL', key: 'epl', name: 'Premier League', oddsKey: 'soccer_epl' },
  PD: { code: 'PD', key: 'laliga', name: 'LaLiga', oddsKey: 'soccer_spain_la_liga' },
  SA: { code: 'SA', key: 'seriea', name: 'Serie A', oddsKey: 'soccer_italy_serie_a' },
  BL1: { code: 'BL1', key: 'bundesliga', name: 'Bundesliga', oddsKey: 'soccer_germany_bundesliga' },
  CL: { code: 'CL', key: 'ucl', name: 'Ligue des champions', oddsKey: 'soccer_uefa_champs_league' },
};
const LEAGUES = (process.env.LEAGUES || 'FL1').split(',').map(s => s.trim()).filter(c => ALL[c]).map(c => ALL[c]);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => { fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.writeFileSync(path.join(OUT, f), JSON.stringify(v)); };

const state = readJSON('_state.json', { oddsList: {}, events: {}, h2h: {}, quota: {} });
const errors = [];

// ---------- football-data.org (10 appels/min en gratuit) ----------
let lastFd = 0;
async function fd(p) {
  if (!FD_KEY) throw new Error('Clé football-data.org absente (secret FOOTBALL_DATA_KEY)');
  const wait = 6500 - (Date.now() - lastFd);
  if (wait > 0) await sleep(wait);
  lastFd = Date.now();
  const r = await fetch('https://api.football-data.org/v4' + p, { headers: { 'X-Auth-Token': FD_KEY } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`football-data.org HTTP ${r.status}${j.message ? ' : ' + j.message : ''}`);
  return j;
}

// ---------- The Odds API ----------
async function oddsApi(p, params) {
  if (!ODDS_KEY) throw new Error('Clé The Odds API absente (secret ODDS_API_KEY)');
  if (state.quota.oddsRemaining != null && state.quota.oddsRemaining < ODDS_MIN_CREDITS) throw new Error(`Crédits The Odds API presque épuisés (${state.quota.oddsRemaining}) : appel suspendu`);
  const qs = new URLSearchParams({ apiKey: ODDS_KEY, bookmakers: BOOKMAKERS, oddsFormat: 'decimal', dateFormat: 'iso', ...params });
  const r = await fetch(`https://api.the-odds-api.com/v4${p}?${qs}`);
  const rem = r.headers.get('x-requests-remaining');
  if (rem !== null) state.quota = { ...state.quota, oddsRemaining: +rem, oddsUsed: +(r.headers.get('x-requests-used') || 0), oddsAt: Date.now() };
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`The Odds API HTTP ${r.status}${j && j.message ? ' : ' + j.message : ''}`);
  return j;
}

// ---------- Conversion ----------
const STATUS = { SCHEDULED: 'NS', TIMED: 'NS', IN_PLAY: 'LIVE', PAUSED: 'HT', FINISHED: 'FT', POSTPONED: 'PST', SUSPENDED: 'SUSP', CANCELLED: 'CANC', AWARDED: 'AWD' };
function simplify(m, league) {
  const t = (x) => ({ id: x.id, name: x.shortName || x.name, full: x.name, short: x.tla, logo: x.crest });
  const ft = m.score && m.score.fullTime;
  return {
    id: m.id, date: m.utcDate, ts: Date.parse(m.utcDate), status: STATUS[m.status] || m.status, statusRaw: m.status,
    leagueKey: league.key, leagueName: league.name, round: m.matchday ? `Journée ${m.matchday}` : (m.stage || ''),
    home: t(m.homeTeam), away: t(m.awayTeam), goals: { home: ft ? ft.home : null, away: ft ? ft.away : null },
    referee: m.referees && m.referees[0] ? m.referees[0].name : null, venue: m.venue || null,
  };
}

// Classement : rang/points officiels (TOTAL) ; bilans domicile/extérieur recalculés à partir
// des résultats réels de la saison (l'offre gratuite ne fournit pas toujours les tableaux HOME/AWAY).
function buildTable(st, finished) {
  const tot = (st && st.standings || []).find(s => s.type === 'TOTAL');
  const acc = new Map();
  const blank = () => ({ played: 0, win: 0, draw: 0, lose: 0, goals: { for: 0, against: 0 } });
  const get = (t) => { if (!acc.has(t.id)) acc.set(t.id, { team: t, all: blank(), home: blank(), away: blank() }); return acc.get(t.id); };
  const add = (o, gf, ga) => { o.played++; o.goals.for += gf; o.goals.against += ga; if (gf > ga) o.win++; else if (gf === ga) o.draw++; else o.lose++; };
  for (const m of finished) {
    if (m.goals.home == null || m.goals.away == null) continue;
    const h = get(m.home), a = get(m.away);
    add(h.all, m.goals.home, m.goals.away); add(h.home, m.goals.home, m.goals.away);
    add(a.all, m.goals.away, m.goals.home); add(a.away, m.goals.away, m.goals.home);
  }
  if (tot) {
    return tot.table.map(r => {
      const c = acc.get(r.team.id) || { home: blank(), away: blank() };
      return {
        rank: r.position, team: { id: r.team.id, name: r.team.shortName || r.team.name, logo: r.team.crest }, points: r.points,
        goalsDiff: r.goalDifference, form: r.form ? r.form.replace(/,/g, '') : null,
        all: { played: r.playedGames, win: r.won, draw: r.draw, lose: r.lost, goals: { for: r.goalsFor, against: r.goalsAgainst } },
        home: c.home, away: c.away,
      };
    });
  }
  if (!acc.size) return null;
  // Classement officiel indisponible : on le reconstruit à partir des résultats
  return [...acc.values()].map(x => ({ ...x, team: { id: x.team.id, name: x.team.name, logo: x.team.logo }, points: x.all.win * 3 + x.all.draw,
    goalsDiff: x.all.goals.for - x.all.goals.against, form: null }))
    .sort((a, b) => b.points - a.points || b.goalsDiff - a.goalsDiff || b.all.goals.for - a.all.goals.for)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

function formStats(teamId, fixtures, n) {
  const list = fixtures.slice(0, n).map(f => {
    const home = f.home.id === teamId;
    const gf = home ? f.goals.home : f.goals.away, ga = home ? f.goals.away : f.goals.home;
    return { id: f.id, date: f.date, home, opp: home ? f.away : f.home, gf, ga, res: gf > ga ? 'V' : gf === ga ? 'N' : 'D', league: f.leagueName };
  });
  const s = { n: list.length, V: 0, N: 0, D: 0, gf: 0, ga: 0, cleanSheets: 0, btts: 0, over25: 0, list };
  for (const m of list) { s[m.res]++; s.gf += m.gf; s.ga += m.ga; if (m.ga === 0) s.cleanSheets++; if (m.gf > 0 && m.ga > 0) s.btts++; if (m.gf + m.ga > 2.5) s.over25++; }
  const split = (h) => { const l = list.filter(m => m.home === h); return { n: l.length, V: l.filter(m => m.res === 'V').length, N: l.filter(m => m.res === 'N').length, D: l.filter(m => m.res === 'D').length, gf: l.reduce((a, m) => a + m.gf, 0), ga: l.reduce((a, m) => a + m.ga, 0) }; };
  s.atHome = split(true); s.away = split(false);
  return s;
}

function analysis({ fix, pred, form, rows, h2h, markets }) {
  const H = fix.home.name, A = fix.away.name;
  const pts = [], risks = [];
  const pct = (x) => Math.round(x * 100) + ' %';
  const dec = (x) => x.toFixed(2).replace('.', ',');
  if (pred) {
    const fav = pred.home > pred.away ? [H, pred.home] : [A, pred.away];
    pts.push(`Le modèle voit ${fav[0]} favori (${pct(fav[1])}), nul ${pct(pred.draw)} ; buts attendus ${dec(pred.xgHome)} – ${dec(pred.xgAway)}.`);
  }
  const f5h = form.home5, f5a = form.away5;
  if (f5h && f5a && f5h.n >= 3 && f5a.n >= 3) {
    const ph = f5h.V * 3 + f5h.N, pa = f5a.V * 3 + f5a.N;
    if (Math.abs(ph - pa) >= 4) {
      const [bt, bs, wt, ws] = ph > pa ? [H, f5h, A, f5a] : [A, f5a, H, f5h];
      pts.push(`Dynamique : ${bt} ${bs.V}V ${bs.N}N ${bs.D}D sur ${bs.n} matchs, contre ${ws.V}V ${ws.N}N ${ws.D}D pour ${wt}.`);
    }
  }
  if (rows.home && rows.away && rows.home.home && rows.away.away && rows.home.home.played >= 3 && rows.away.away.played >= 3) {
    const hh = rows.home.home, aa = rows.away.away;
    pts.push(`À domicile, ${H} : ${hh.win}V ${hh.draw}N ${hh.lose}D ; à l'extérieur, ${A} : ${aa.win}V ${aa.draw}N ${aa.lose}D.`);
  }
  const f10h = form.home10, f10a = form.away10;
  if (f10h && f10a && f10h.n >= 5 && f10a.n >= 5) {
    const o = (f10h.over25 + f10a.over25) / (f10h.n + f10a.n), b = (f10h.btts + f10a.btts) / (f10h.n + f10a.n);
    if (o >= 0.6 || o <= 0.35) pts.push(`Tendance buts : ${pct(o)} de leurs 10 derniers matchs à +2,5 buts, ${pct(b)} avec les deux équipes qui marquent.`);
  }
  if (pred && pred.reliability === 'faible') risks.push(`Fiabilité faible : ${pred.reliabilityReason}.`);
  if (h2h && h2h.length >= 3 && pred) {
    const fav = pred.home > pred.away ? fix.home.id : fix.away.id;
    const favWins = h2h.filter(m => (m.home.id === fav && m.goals.home > m.goals.away) || (m.away.id === fav && m.goals.away > m.goals.home)).length;
    if (favWins / h2h.length < 0.3) risks.push(`Face-à-face : le favori du modèle n'a gagné que ${favWins} des ${h2h.length} derniers duels.`);
  }
  const m1 = markets && markets.find(m => m.market === 'h2h');
  if (m1) {
    const big = m1.outcomes.filter(o => o.model != null && o.marketAvg != null && Math.abs(o.model - o.marketAvg) >= 0.08);
    if (big.length) risks.push(`Gros écart modèle/marché sur ${big.map(o => o.label.replace(/^[12N] · /, '')).join(', ')} : le marché intègre sans doute une info absente du modèle (absences, rotation).`);
  }
  risks.push('Compositions et blessés non vérifiés (non fournis par les sources gratuites) : contrôle-les avant de parier.');
  return [...pts.slice(0, 3).map(t => ({ type: 'plus', text: t })), ...risks.slice(0, 2).map(t => ({ type: 'risk', text: t }))].slice(0, 5);
}

// ---------- Programme principal ----------
async function run() {
  const now = Date.now();
  const prevList = readJSON('matches.json', { matches: [] });
  const predictions = readJSON('predictions.json', {});
  const outMatches = [];

  for (const league of LEAGUES) {
    // 1) Matchs de la saison + classement
    let season = null, st = null;
    try { season = await fd(`/competitions/${league.code}/matches`); } catch (e) { errors.push(`${league.name} – matchs : ${e.message}`); }
    try { st = await fd(`/competitions/${league.code}/standings`); } catch (e) { errors.push(`${league.name} – classement : ${e.message}`); }
    if (!season) { outMatches.push(...prevList.matches.filter(m => m.leagueKey === league.key)); continue; }

    const all = season.matches.map(m => simplify(m, league));
    const finished = all.filter(m => m.status === 'FT').sort((a, b) => b.ts - a.ts);
    const table = buildTable(st, finished);
    const window = all.filter(m => m.ts > now - 3 * 864e5 && m.ts < now + 14 * 864e5);

    // 2) Cotes : liste (h2h + totals) toutes les ODDS_LIST_HOURS h
    let events = state.oddsList[league.oddsKey] && state.oddsList[league.oddsKey].data || [];
    const lastList = state.oddsList[league.oddsKey] && state.oddsList[league.oddsKey].at || 0;
    if (now - lastList > ODDS_LIST_HOURS * 3600e3) {
      try { events = await oddsApi(`/sports/${league.oddsKey}/odds`, { markets: 'h2h,totals' }); state.oddsList[league.oddsKey] = { at: now, data: events }; }
      catch (e) { errors.push(`${league.name} – cotes : ${e.message}`); }
    }
    const { map } = odds.matchEvents(window, events);

    for (const f of window) {
      const ev = map.get(f.id);
      // 3) Cotes détaillées : une fois par match, dans les ODDS_EVENT_WINDOW_H heures avant le coup d'envoi
      let full = state.events[ev && ev.id];
      if (ev && f.status === 'NS' && f.ts - now < ODDS_EVENT_WINDOW_H * 3600e3 && f.ts > now && !(full && full.at > f.ts - ODDS_EVENT_WINDOW_H * 3600e3)) {
        try { full = { at: now, data: await oddsApi(`/sports/${league.oddsKey}/events/${ev.id}/odds`, { markets: EVENT_MARKETS }) }; state.events[ev.id] = full; }
        catch (e) { errors.push(`${f.home.name}–${f.away.name} cotes détaillées : ${e.message}`); }
      }
      const evData = full && full.data ? full.data : ev;
      const oddsAt = full && full.data ? full.at : (state.oddsList[league.oddsKey] || {}).at;

      // 4) Face-à-face (rafraîchi chaque semaine, seulement pour les matchs des 7 prochains jours)
      let h2h = state.h2h[f.id] && state.h2h[f.id].data || null;
      if (f.status === 'NS' && f.ts < now + 7 * 864e5 && !(state.h2h[f.id] && now - state.h2h[f.id].at < 7 * 864e5)) {
        try {
          const r = await fd(`/matches/${f.id}/head2head?limit=10`);
          h2h = (r.matches || []).map(m => simplify(m, league)).filter(m => m.status === 'FT' && m.id !== f.id).sort((a, b) => b.ts - a.ts);
          state.h2h[f.id] = { at: now, data: h2h };
        } catch (e) { state.h2h[f.id] = { at: now, data: null, error: e.message }; }
      }

      // 5) Forme (championnat) et modèle
      const past = (id) => finished.filter(m => (m.home.id === id || m.away.id === id) && m.ts < f.ts);
      const ph = past(f.home.id), pa = past(f.away.id);
      const form = { home5: formStats(f.home.id, ph, 5), home10: formStats(f.home.id, ph, 10), away5: formStats(f.away.id, pa, 5), away10: formStats(f.away.id, pa, 10) };
      const rows = { home: table && table.find(r => r.team.id === f.home.id), away: table && table.find(r => r.team.id === f.away.id) };
      const errs = {};
      let pred = null, matrix = null;
      if (table) {
        const lam = model.computeLambdas({ table, homeId: f.home.id, awayId: f.away.id,
          homeForm: { n: form.home10.n, gf: form.home10.gf, ga: form.home10.ga }, awayForm: { n: form.away10.n, gf: form.away10.gf, ga: form.away10.ga } });
        if (lam.error) errs.model = lam.error;
        else { matrix = model.scoreMatrix(lam.lh, lam.la); pred = { ...model.summary(matrix, lam.lh, lam.la), reliability: lam.reliability, reliabilityReason: lam.reliabilityReason }; }
      } else errs.model = 'Classement domicile/extérieur indisponible';

      let markets = [];
      if (evData) {
        markets = odds.buildMarkets(evData);
        for (const m of markets) for (const o of m.outcomes) {
          o.model = matrix ? model.outcomeProb(matrix, m.market, o) : null;
          o.edge = o.model != null && o.marketAvg != null ? o.model - o.marketAvg : null;
          o.ev = o.model != null && o.best ? o.model * o.best.price - 1 : null;
        }
      } else errs.odds = events.length ? 'Aucune cote trouvée pour ce match' : 'Cotes indisponibles';
      if (state.h2h[f.id] && state.h2h[f.id].error) errs.h2h = state.h2h[f.id].error;

      writeJSON(`match/${f.id}.json`, {
        fixture: f, standings: table, rows, form, h2h, prediction: pred, markets, errors: errs,
        oddsMeta: oddsAt ? { cachedAt: oddsAt, detailed: !!(full && full.data) } : null,
        analysis: analysis({ fix: f, pred, form, rows, h2h, markets }), generatedAt: now,
      });

      // 6) Historique des prédictions (figé au coup d'envoi)
      if (pred && f.status === 'NS' && f.ts > now) {
        const m = markets.find(x => x.market === 'h2h');
        const mk = (side) => { const o = m && m.outcomes.find(x => x.side === side); return o ? { avg: o.marketAvg, winamax: (o.books.find(b => b.key === 'winamax_fr') || {}).fair ?? null } : null; };
        const prev = predictions[f.id] || {};
        predictions[f.id] = { ...prev, id: f.id, leagueKey: league.key, date: f.date, ts: f.ts, home: f.home.name, away: f.away.name,
          model: { home: pred.home, draw: pred.draw, away: pred.away, over25: pred.over25, btts: pred.btts, xgHome: pred.xgHome, xgAway: pred.xgAway },
          market: m ? { home: mk('home'), draw: mk('draw'), away: mk('away') } : (prev.market || null), reliability: pred.reliability, savedAt: now };
      }
      outMatches.push({ ...f, eventId: ev ? ev.id : null, hasWinamax: !!(evData && evData.bookmakers.some(b => b.key === 'winamax_fr')), odds: evData ? odds.h2hSummary(evData) : null });
    }

    // 7) Résolution des prédictions passées (sans appel supplémentaire)
    for (const p of Object.values(predictions)) {
      if (p.result || p.leagueKey !== league.key) continue;
      const m = all.find(x => x.id === p.id);
      if (!m) continue;
      if (m.status === 'FT' && m.goals.home != null) p.result = { home: m.goals.home, away: m.goals.away };
      else if (['PST', 'CANC', 'AWD'].includes(m.status) && m.ts < now - 864e5) p.result = { void: true };
    }
  }

  // Nettoyage du cache d'état
  for (const k of Object.keys(state.events)) if (now - state.events[k].at > 4 * 864e5) delete state.events[k];
  for (const k of Object.keys(state.h2h)) if (now - state.h2h[k].at > 14 * 864e5) delete state.h2h[k];
  const keep = new Set(outMatches.map(m => String(m.id)));
  const dir = path.join(OUT, 'match');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (!keep.has(f.replace('.json', '')) && !predictions[f.replace('.json', '')]) fs.unlinkSync(path.join(dir, f));

  outMatches.sort((a, b) => a.ts - b.ts);
  writeJSON('matches.json', { matches: outMatches, leagues: LEAGUES.map(l => ({ key: l.key, name: l.name })), errors, updatedAt: now, quota: state.quota, bookmakers: BOOKMAKERS.split(',') });
  writeJSON('predictions.json', predictions);
  writeJSON('_state.json', state);
  console.log(`OK : ${outMatches.length} matchs, ${errors.length} erreur(s)`, errors);
}

run().catch(e => { console.error(e); process.exit(1); });
