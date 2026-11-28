'use strict';
// Agrégation des données : liste des matchs, fiche match, prédictions, historique.
const config = require('./config');
const { cached, peek } = require('./cache');
const { apiFootball, oddsApi } = require('./apis');
const odds = require('./odds');
const model = require('./model');
const store = require('./store');

const T = config.ttl;
const FINISHED = ['FT', 'AET', 'PEN'];
const VOID = ['PST', 'CANC', 'ABD', 'AWD', 'WO'];
const LIVE = ['1H', 'HT', '2H', 'ET', 'BT', 'P', 'SUSP', 'INT', 'LIVE'];

const leagueByKey = (k) => config.leagues.find(l => l.key === k);
const leagueByAf = (id) => config.leagues.find(l => l.afId === id);

function parisDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function simplifyFixture(x) {
  const l = leagueByAf(x.league.id);
  return {
    id: x.fixture.id, date: x.fixture.date, ts: x.fixture.timestamp * 1000,
    status: x.fixture.status.short, statusLong: x.fixture.status.long, elapsed: x.fixture.status.elapsed,
    venue: x.fixture.venue ? [x.fixture.venue.name, x.fixture.venue.city].filter(Boolean).join(', ') : null,
    referee: x.fixture.referee || null,
    leagueKey: l ? l.key : null, leagueId: x.league.id, leagueName: x.league.name, round: x.league.round, season: x.league.season,
    home: { id: x.teams.home.id, name: x.teams.home.name, logo: x.teams.home.logo },
    away: { id: x.teams.away.id, name: x.teams.away.name, logo: x.teams.away.logo },
    goals: x.goals, fulltime: x.score && x.score.fulltime,
  };
}

// ---------- API-Football ----------

async function currentSeason(league) {
  const r = await cached(`af:season:${league.afId}`, 1440, () => apiFootball('leagues', { id: league.afId, current: 'true' }));
  if (r.error) return { error: r.error };
  const s = r.response[0] && r.response[0].seasons.find(x => x.current);
  return s ? { season: s.year } : { error: 'Saison en cours indisponible' };
}

async function leagueFixtures(league) {
  const s = await currentSeason(league);
  if (s.error) return s;
  const now = new Date();
  const from = parisDate(new Date(now.getTime() - 3 * 864e5));
  const to = parisDate(new Date(now.getTime() + 14 * 864e5));
  const r = await cached(`af:fixtures:${league.afId}:${s.season}:${from}`, T.fixtures, () =>
    apiFootball('fixtures', { league: league.afId, season: s.season, from, to, timezone: config.timezone }));
  if (r.error) return r;
  return { fixtures: r.response.map(simplifyFixture), cachedAt: r._cachedAt };
}

async function fixtureById(id) {
  const prev = peek(`af:fixture:${id}`);
  let ttl = 60;
  if (prev && prev.response && prev.response[0]) {
    const f = prev.response[0];
    const st = f.fixture.status.short;
    const dt = f.fixture.timestamp * 1000 - Date.now();
    if (FINISHED.includes(st) || VOID.includes(st)) ttl = 7 * 1440;
    else if (LIVE.includes(st) || dt < 3 * 3600e3) ttl = 5;
  }
  const r = await cached(`af:fixture:${id}`, ttl, () => apiFootball('fixtures', { id, timezone: config.timezone }));
  if (r.error) return r;
  if (!r.response[0]) return { error: 'Match introuvable' };
  return { fixture: simplifyFixture(r.response[0]) };
}

async function standings(league, season) {
  const r = await cached(`af:standings:${league.afId}:${season}`, T.standings, () => apiFootball('standings', { league: league.afId, season }));
  if (r.error) return r;
  const lg = r.response[0] && r.response[0].league;
  if (!lg || !lg.standings || !lg.standings.length) return { error: 'Classement indisponible' };
  return { table: lg.standings[0], groups: lg.standings };
}

async function teamLast(teamId, n = 10) {
  const r = await cached(`af:last:${teamId}:${n}`, T.teamLast, () => apiFootball('fixtures', { team: teamId, last: n, timezone: config.timezone }));
  if (r.error) return r;
  return { fixtures: r.response.map(simplifyFixture).filter(f => FINISHED.includes(f.status)).sort((a, b) => b.ts - a.ts) };
}

async function headToHead(a, b) {
  const [x, y] = [a, b].sort((p, q) => p - q);
  const r = await cached(`af:h2h:${x}-${y}`, T.h2h, () => apiFootball('fixtures/headtohead', { h2h: `${x}-${y}`, last: 10, timezone: config.timezone }));
  if (r.error) return r;
  return { fixtures: r.response.map(simplifyFixture).filter(f => FINISHED.includes(f.status)).sort((p, q) => q.ts - p.ts) };
}

const REASONS = [
  [/suspend|red card|yellow card|carton/i, 'Suspendu'], [/knee/i, 'Genou'], [/hamstring/i, 'Ischio-jambiers'], [/ankle/i, 'Cheville'],
  [/thigh/i, 'Cuisse'], [/calf/i, 'Mollet'], [/groin/i, 'Adducteurs'], [/muscle/i, 'Blessure musculaire'], [/back/i, 'Dos'],
  [/foot/i, 'Pied'], [/shoulder/i, 'Épaule'], [/illness|sick/i, 'Maladie'], [/hip/i, 'Hanche'], [/achilles/i, "Tendon d'Achille"],
  [/concussion|head/i, 'Commotion / tête'], [/international/i, 'Sélection nationale'], [/personal/i, 'Raisons personnelles'],
  [/injury/i, 'Blessure'], [/inactive|lack of fitness/i, 'Manque de forme'], [/coach|decision/i, "Choix de l'entraîneur"],
];
const frReason = (r) => { for (const [re, t] of REASONS) if (re.test(r || '')) return t; return r || 'Indisponible'; };

async function injuries(fixtureId) {
  const r = await cached(`af:injuries:${fixtureId}`, T.injuries, () => apiFootball('injuries', { fixture: fixtureId }));
  if (r.error) return r;
  return {
    list: r.response.map(x => ({
      teamId: x.team.id, player: x.player.name, photo: x.player.photo,
      status: x.player.type === 'Questionable' ? 'Incertain' : 'Absent',
      reason: frReason(x.player.reason), reasonRaw: x.player.reason,
      suspended: /suspend|red card|yellow card/i.test(x.player.reason || ''),
    })),
  };
}

async function lineups(fix) {
  const kickoff = fix.ts;
  const expectedAt = kickoff - 60 * 60e3;
  const base = { expectedAt, kickoff };
  // Pas d'appel API avant H-2 : les compositions ne sont jamais publiées si tôt.
  if (Date.now() < kickoff - 2 * 3600e3 && !LIVE.includes(fix.status) && !FINISHED.includes(fix.status)) {
    return { ...base, available: false, reason: 'pas encore publiées' };
  }
  const done = FINISHED.includes(fix.status);
  const key = `af:lineups:${fix.id}`;
  const prev = peek(key);
  const ttl = prev && prev.response && prev.response.length ? (done ? 7 * 1440 : 30) : T.lineupsPoll;
  const r = await cached(key, ttl, () => apiFootball('fixtures/lineups', { fixture: fix.id }));
  if (r.error) return { ...base, available: false, error: r.error };
  if (!r.response.length) return { ...base, available: false, reason: 'pas encore publiées' };
  return {
    ...base, available: true, checkedAt: r._cachedAt,
    teams: r.response.map(t => ({
      teamId: t.team.id, name: t.team.name, logo: t.team.logo, formation: t.formation, coach: t.coach && t.coach.name,
      startXI: (t.startXI || []).map(p => ({ name: p.player.name, number: p.player.number, pos: p.player.pos, grid: p.player.grid })),
      subs: (t.substitutes || []).map(p => ({ name: p.player.name, number: p.player.number, pos: p.player.pos })),
    })),
  };
}

// ---------- The Odds API ----------

async function oddsList(league) {
  const r = await cached(`odds:list:${league.oddsKey}`, T.oddsList, () => oddsApi(`/sports/${league.oddsKey}/odds`, {
    bookmakers: config.bookmakers.join(','), markets: 'h2h,totals', oddsFormat: 'decimal', dateFormat: 'iso',
  }));
  if (r.error) return r;
  return { events: r.data || [], cachedAt: r._cachedAt, stale: r._stale };
}

async function eventOdds(league, eventId) {
  const key = `odds:event:${eventId}`;
  return cached(key, T.oddsEvent, async () => {
    // Si un marché n'est pas accepté pour ce sport, on réessaie avec une liste plus courte.
    const tries = [config.eventMarkets, ['h2h', 'totals', 'btts', 'draw_no_bet', 'double_chance'], ['h2h', 'totals']];
    let last;
    for (const mk of tries) {
      last = await oddsApi(`/sports/${league.oddsKey}/events/${eventId}/odds`, {
        bookmakers: config.bookmakers.join(','), markets: mk.join(','), oddsFormat: 'decimal', dateFormat: 'iso',
      });
      if (!last.error || !/422/.test(last.error)) break;
    }
    return last;
  });
}

// ---------- Forme ----------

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

// ---------- Analyse courte (règles déterministes à partir des données) ----------

function analysis(ctx) {
  const { fix, pred, form, rows, inj, h2h, markets } = ctx;
  const H = fix.home.name, A = fix.away.name;
  const pts = [], risks = [];
  const pct = (x) => Math.round(x * 100) + ' %';

  if (pred) {
    const fav = pred.home > pred.away ? [H, pred.home] : [A, pred.away];
    pts.push(`Le modèle voit ${fav[0]} favori (${pct(fav[1])}), nul ${pct(pred.draw)} ; buts attendus ${pred.xgHome.toFixed(2).replace('.', ',')} – ${pred.xgAway.toFixed(2).replace('.', ',')}.`);
  }
  const f5h = form.home5, f5a = form.away5;
  if (f5h && f5a && f5h.n >= 3 && f5a.n >= 3) {
    const ph = f5h.V * 3 + f5h.N, pa = f5a.V * 3 + f5a.N;
    if (Math.abs(ph - pa) >= 4) {
      const [bt, bs, wt, ws] = ph > pa ? [H, f5h, A, f5a] : [A, f5a, H, f5h];
      pts.push(`Dynamique : ${bt} ${bs.V}V ${bs.N}N ${bs.D}D sur ${bs.n} matchs, contre ${ws.V}V ${ws.N}N ${ws.D}D pour ${wt}.`);
    }
  }
  if (rows.home && rows.away && rows.home.home.played >= 3 && rows.away.away.played >= 3) {
    const hh = rows.home.home, aa = rows.away.away;
    pts.push(`À domicile, ${H} : ${hh.win}V ${hh.draw}N ${hh.lose}D ; à l'extérieur, ${A} : ${aa.win}V ${aa.draw}N ${aa.lose}D.`);
  }
  const f10h = form.home10, f10a = form.away10;
  if (f10h && f10a && f10h.n >= 5 && f10a.n >= 5) {
    const o = (f10h.over25 + f10a.over25) / (f10h.n + f10a.n), b = (f10h.btts + f10a.btts) / (f10h.n + f10a.n);
    if (o >= 0.6 || o <= 0.35) pts.push(`Tendance buts : ${pct(o)} de leurs 10 derniers matchs à +2,5 buts, ${pct(b)} avec les deux équipes qui marquent.`);
  }
  // Risques
  if (inj && inj.list) {
    const cnt = (id) => inj.list.filter(x => x.teamId === id && x.status === 'Absent').length;
    const ch = cnt(fix.home.id), ca = cnt(fix.away.id);
    if (ch >= 3 || ca >= 3) risks.push(`Absences : ${ch} côté ${H}, ${ca} côté ${A} (voir onglet Effectifs).`);
  }
  if (pred && pred.reliability === 'faible') risks.push(`Fiabilité faible : ${pred.reliabilityReason}.`);
  if (h2h && h2h.length >= 3 && pred) {
    const fav = pred.home > pred.away ? fix.home.id : fix.away.id;
    const favWins = h2h.filter(m => (m.home.id === fav && m.goals.home > m.goals.away) || (m.away.id === fav && m.goals.away > m.goals.home)).length;
    if (favWins / h2h.length < 0.3) risks.push(`Confrontations directes : le favori du modèle n'a gagné que ${favWins} des ${h2h.length} derniers duels.`);
  }
  const m1 = markets && markets.find(m => m.market === 'h2h');
  if (m1) {
    const big = m1.outcomes.filter(o => o.model != null && o.marketAvg != null && Math.abs(o.model - o.marketAvg) >= 0.08);
    if (big.length) risks.push(`Gros écart modèle/marché sur ${big.map(o => o.label.replace(/^[12N] · /, '')).join(', ')} : le marché intègre peut-être une info absente du modèle (absences, rotation).`);
  }
  const lines = [...pts.slice(0, 3).map(t => ({ type: 'plus', text: t })), ...risks.slice(0, 2).map(t => ({ type: 'risk', text: t }))];
  if (lines.length < 3 && !pred) lines.push({ type: 'risk', text: 'Modèle indisponible : données de saison insuffisantes.' });
  return lines.slice(0, 5);
}

// ---------- Liste des matchs ----------

async function matchList() {
  const out = [];
  const errors = [];
  let oddsCachedAt = null;
  for (const league of config.leagues) {
    const [fx, od] = await Promise.all([leagueFixtures(league), oddsList(league)]);
    if (fx.error) errors.push(`${league.name} – matchs : ${fx.error}`);
    if (od.error) errors.push(`${league.name} – cotes : ${od.error}`);
    if (od.cachedAt) oddsCachedAt = od.cachedAt;
    const fixtures = fx.fixtures || [];
    const events = od.events || [];
    const { map, unmatched } = odds.matchEvents(fixtures, events);
    for (const f of fixtures) {
      const ev = map.get(f.id);
      out.push({
        ...f, leagueKey: league.key, leagueName: league.name, eventId: ev ? ev.id : null,
        hasWinamax: !!(ev && ev.bookmakers.some(b => b.key === 'winamax_fr')),
        odds: ev ? odds.h2hSummary(ev) : null,
      });
    }
    for (const ev of unmatched) {
      if (new Date(ev.commence_time).getTime() < Date.now() - 3 * 3600e3) continue;
      out.push({
        id: null, eventId: ev.id, date: ev.commence_time, ts: new Date(ev.commence_time).getTime(), status: 'NS',
        leagueKey: league.key, leagueName: league.name, home: { name: ev.home_team }, away: { name: ev.away_team },
        hasWinamax: ev.bookmakers.some(b => b.key === 'winamax_fr'), odds: odds.h2hSummary(ev), unmatched: true,
      });
    }
  }
  out.sort((a, b) => a.ts - b.ts);
  // Index fixture -> événement de cotes, pour la fiche match
  const idx = store.load('eventIndex', {});
  for (const m of out) if (m.id && m.eventId) idx[m.id] = { eventId: m.eventId, league: m.leagueKey };
  store.save('eventIndex', idx);
  return { matches: out, errors, oddsCachedAt, leagues: config.leagues.map(l => ({ key: l.key, name: l.name })) };
}

// ---------- Fiche match ----------

async function matchDetail(fixtureId, { withEventOdds = true } = {}) {
  const fr = await fixtureById(fixtureId);
  if (fr.error) return { error: fr.error };
  const fix = fr.fixture;
  const league = leagueByAf(fix.leagueId);
  const errors = {};

  const [st, lastH, lastA, h2h, inj, lu] = await Promise.all([
    standings({ afId: fix.leagueId }, fix.season), teamLast(fix.home.id, 10), teamLast(fix.away.id, 10),
    headToHead(fix.home.id, fix.away.id), injuries(fix.id), lineups(fix),
  ]);
  for (const [k, v] of Object.entries({ standings: st, formHome: lastH, formAway: lastA, h2h, injuries: inj })) if (v.error) errors[k] = v.error;

  // On exclut le match lui-même de la forme (s'il est terminé)
  const lh = (lastH.fixtures || []).filter(f => f.id !== fix.id && f.ts < fix.ts);
  const la = (lastA.fixtures || []).filter(f => f.id !== fix.id && f.ts < fix.ts);
  const form = {
    home5: lastH.error ? null : formStats(fix.home.id, lh, 5), home10: lastH.error ? null : formStats(fix.home.id, lh, 10),
    away5: lastA.error ? null : formStats(fix.away.id, la, 5), away10: lastA.error ? null : formStats(fix.away.id, la, 10),
  };
  const table = st.table || null;
  const rows = { home: table && table.find(r => r.team.id === fix.home.id), away: table && table.find(r => r.team.id === fix.away.id) };

  // Modèle
  let pred = null, matrix = null;
  if (table) {
    const lam = model.computeLambdas({
      table, homeId: fix.home.id, awayId: fix.away.id,
      homeForm: form.home10 && { n: form.home10.n, gf: form.home10.gf, ga: form.home10.ga },
      awayForm: form.away10 && { n: form.away10.n, gf: form.away10.gf, ga: form.away10.ga },
    });
    if (lam.error) errors.model = lam.error;
    else {
      matrix = model.scoreMatrix(lam.lh, lam.la);
      pred = { ...model.summary(matrix, lam.lh, lam.la), reliability: lam.reliability, reliabilityReason: lam.reliabilityReason };
    }
  } else errors.model = 'Classement indisponible';

  // Cotes
  let markets = [], oddsMeta = null;
  const idx = store.load('eventIndex', {})[fix.id];
  if (league && idx) {
    let ev = null;
    if (withEventOdds) {
      const r = await eventOdds(league, idx.eventId);
      if (r.error) errors.odds = r.error; else { ev = r.data; oddsMeta = { cachedAt: r._cachedAt, stale: r._stale }; }
    }
    if (!ev) {
      const l = peek(`odds:list:${league.oddsKey}`);
      ev = l && l.data && l.data.find(e => e.id === idx.eventId);
      if (ev && !oddsMeta) oddsMeta = { fromList: true };
    }
    if (ev) {
      markets = odds.buildMarkets(ev);
      for (const m of markets) for (const o of m.outcomes) {
        o.model = matrix ? model.outcomeProb(matrix, m.market, o) : null;
        o.edge = o.model != null && o.marketAvg != null ? o.model - o.marketAvg : null;
        o.ev = o.model != null && o.best ? o.model * o.best.price - 1 : null;
      }
    }
  } else if (!errors.odds) errors.odds = league ? 'Aucune cote trouvée pour ce match' : 'Compétition non suivie pour les cotes';

  const detail = {
    fixture: fix, standings: table, standingsGroups: st.groups || null, rows, form,
    h2h: h2h.fixtures || null, injuries: inj.list || null, lineups: lu, prediction: pred, markets, oddsMeta, errors,
  };
  detail.analysis = analysis({ fix, pred, form, rows, inj, h2h: h2h.fixtures, markets });
  if (pred && fix.ts > Date.now()) snapshot(fix, pred, markets);
  return detail;
}

// ---------- Historique des prédictions ----------

function snapshot(fix, pred, markets) {
  const all = store.load('predictions', {});
  const m = markets.find(x => x.market === 'h2h');
  const mk = (side) => { const o = m && m.outcomes.find(x => x.side === side); return o ? { avg: o.marketAvg, winamax: (o.books.find(b => b.key === 'winamax_fr') || {}).fair ?? null } : null; };
  const t = markets.find(x => x.market === 'totals' && x.line === 2.5);
  const ov = t && t.outcomes.find(o => o.side === 'over');
  const bt = markets.find(x => x.market === 'btts');
  const by = bt && bt.outcomes.find(o => o.side === 'yes');
  const prev = all[fix.id] || {};
  all[fix.id] = {
    ...prev, id: fix.id, leagueKey: fix.leagueKey, date: fix.date, ts: fix.ts, home: fix.home.name, away: fix.away.name,
    model: { home: pred.home, draw: pred.draw, away: pred.away, over25: pred.over25, btts: pred.btts, xgHome: pred.xgHome, xgAway: pred.xgAway },
    market: m ? { home: mk('home'), draw: mk('draw'), away: mk('away'), over25: ov ? ov.marketAvg : (prev.market && prev.market.over25) ?? null, btts: by ? by.marketAvg : (prev.market && prev.market.btts) ?? null } : (prev.market || null),
    reliability: pred.reliability, savedAt: Date.now(),
  };
  store.save('predictions', all);
}

async function resolvePredictions() {
  const all = store.load('predictions', {});
  let changed = false;
  for (const p of Object.values(all)) {
    if (p.result || Date.now() < p.ts + 2.5 * 3600e3) continue;
    const r = await fixtureById(p.id);
    if (r.error) continue;
    const f = r.fixture;
    if (VOID.includes(f.status)) { p.result = { void: true, status: f.status }; changed = true; }
    else if (FINISHED.includes(f.status)) {
      const g = f.fulltime && f.fulltime.home != null ? f.fulltime : f.goals;
      p.result = { home: g.home, away: g.away }; changed = true;
    }
  }
  if (changed) store.save('predictions', all);
  return all;
}

function predictionStats(all) {
  const done = Object.values(all).filter(p => p.result && !p.result.void && p.result.home != null);
  const argmax = (o) => (o ? ['home', 'draw', 'away'].reduce((a, k) => ((o[k] ?? -1) > (o[a] ?? -1) ? k : a), 'home') : null);
  const outcome = (r) => (r.home > r.away ? 'home' : r.home === r.away ? 'draw' : 'away');
  const s = { n: done.length, model: { hit: 0, brier: 0, over25Hit: 0, bttsHit: 0, byRel: {} }, market: { n: 0, hit: 0, brier: 0 } };
  for (const p of done) {
    const o = outcome(p.result);
    if (argmax(p.model) === o) s.model.hit++;
    s.model.brier += ['home', 'draw', 'away'].reduce((a, k) => a + ((p.model[k] || 0) - (k === o ? 1 : 0)) ** 2, 0);
    const tg = p.result.home + p.result.away;
    if ((p.model.over25 >= 0.5) === (tg > 2.5)) s.model.over25Hit++;
    if ((p.model.btts >= 0.5) === (p.result.home > 0 && p.result.away > 0)) s.model.bttsHit++;
    const rel = p.reliability || '?';
    s.model.byRel[rel] = s.model.byRel[rel] || { n: 0, hit: 0 };
    s.model.byRel[rel].n++; if (argmax(p.model) === o) s.model.byRel[rel].hit++;
    if (p.market && p.market.home && p.market.home.avg != null) {
      const mp = { home: p.market.home.avg, draw: p.market.draw && p.market.draw.avg, away: p.market.away && p.market.away.avg };
      s.market.n++;
      if (argmax(mp) === o) s.market.hit++;
      s.market.brier += ['home', 'draw', 'away'].reduce((a, k) => a + ((mp[k] || 0) - (k === o ? 1 : 0)) ** 2, 0);
    }
  }
  if (s.n) s.model.brier /= s.n;
  if (s.market.n) s.market.brier /= s.market.n;
  return s;
}

module.exports = {
  matchList, matchDetail, lineups, fixtureById, resolvePredictions, predictionStats, leagueFixtures,
  leagueByKey, FINISHED, LIVE, snapshotForUpcoming: async () => {
    // Pré-calcul des prédictions des matchs des prochaines 36 h (sans dépenser de crédits de cotes)
    for (const league of config.leagues) {
      const fx = await leagueFixtures(league);
      if (fx.error) continue;
      for (const f of fx.fixtures) {
        if (f.status !== 'NS' || f.ts < Date.now() || f.ts > Date.now() + 36 * 3600e3) continue;
        try { await matchDetail(f.id, { withEventOdds: false }); } catch (e) { console.error('snapshot', f.id, e.message); }
      }
    }
  },
};
