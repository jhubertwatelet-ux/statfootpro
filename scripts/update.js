'use strict';
// Mise à jour des données — exécutée gratuitement par GitHub Actions (toutes les 20 min).
// Sources : ESPN (matchs, résultats, classements, compos, blessés — source NON officielle)
//           The Odds API (cotes, offre gratuite 500 crédits/mois, budget réparti sur le mois).
// Rien n'est inventé : en cas d'échec, l'ancienne donnée est conservée et l'erreur affichée.
const fs = require('fs');
const path = require('path');
const model = require('./lib/model');
const odds = require('./lib/odds');

const ODDS_KEY = process.env.ODDS_API_KEY || '';
const OUT = path.join(__dirname, '..', 'docs', 'data');
const BOOKMAKERS = 'winamax_fr,unibet_fr,betclic_fr,pmu_fr,netbet_fr';
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ODDS_MONTHLY = +(process.env.ODDS_MONTHLY_CREDITS || 500);
const ODDS_RESERVE = 20;

const ALL = {
  ligue1: { slug: 'fra.1', name: 'Ligue 1', short: 'Ligue 1', emoji: '🇫🇷', oddsKey: 'soccer_france_ligue_one' },
  epl: { slug: 'eng.1', name: 'Premier League', short: 'Premier League', emoji: '🇬🇧', oddsKey: 'soccer_epl' },
  laliga: { slug: 'esp.1', name: 'LaLiga', short: 'LaLiga', emoji: '🇪🇸', oddsKey: 'soccer_spain_la_liga' },
  bundesliga: { slug: 'ger.1', name: 'Bundesliga', short: 'Bundesliga', emoji: '🇩🇪', oddsKey: 'soccer_germany_bundesliga' },
  seriea: { slug: 'ita.1', name: 'Serie A', short: 'Serie A', emoji: '🇮🇹', oddsKey: 'soccer_italy_serie_a' },
  turquie: { slug: 'tur.1', name: 'Süper Lig (Turquie)', short: 'Turquie', emoji: '🇹🇷', oddsKey: 'soccer_turkey_super_league' },
  ucl: { slug: 'uefa.champions', name: 'Ligue des champions', short: 'LDC', emoji: '⭐', oddsKey: 'soccer_uefa_champs_league' },
  uel: { slug: 'uefa.europa', name: 'Ligue Europa', short: 'Europa', emoji: '🟠', oddsKey: 'soccer_uefa_europa_league' },
  uecl: { slug: 'uefa.europa.conf', name: 'Conference League', short: 'Conférence', emoji: '🟢', oddsKey: 'soccer_uefa_europa_conference_league' },
  cdf: { slug: 'fra.coupe_de_france', name: 'Coupe de France', short: 'Coupe de France', emoji: '🏆', cup: true, oddsKey: 'soccer_france_coupe_de_france' },
  facup: { slug: 'eng.fa', name: 'FA Cup (Angleterre)', short: 'FA Cup', emoji: '🏆', cup: true, oddsKey: 'soccer_fa_cup' },
  eflcup: { slug: 'eng.league_cup', name: 'Coupe de la Ligue anglaise', short: 'League Cup', emoji: '🏆', cup: true, oddsKey: 'soccer_england_efl_cup' },
  copa: { slug: 'esp.copa_del_rey', name: 'Coupe du Roi (Espagne)', short: 'Coupe du Roi', emoji: '🏆', cup: true, oddsKey: 'soccer_spain_copa_del_rey' },
  dfb: { slug: 'ger.dfb_pokal', name: "Coupe d'Allemagne", short: 'DFB-Pokal', emoji: '🏆', cup: true, oddsKey: 'soccer_germany_dfb_pokal' },
  coppa: { slug: 'ita.coppa_italia', name: "Coupe d'Italie", short: 'Coppa Italia', emoji: '🏆', cup: true, oddsKey: 'soccer_italy_coppa_italia' },
};
const LEAGUES = (process.env.LEAGUES || Object.keys(ALL).join(',')).split(',').map(s => s.trim()).filter(k => ALL[k]).map(k => ({ key: k, ...ALL[k] }));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => { const p = path.join(OUT, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const now = Date.now();
const H = 3600e3;
const ymd = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

const state = readJSON('_espn_state.json', { cache: {}, starters: {}, odds: { list: {} }, quota: {}, lastFull: 0 });
state.odds = state.odds || { list: {} }; state.cache = state.cache || {}; delete state.starters; state.sheets = state.sheets || {};
const errors = [];

// ---------- ESPN (avec cache) ----------
let espnCalls = 0;
// transform : ne garde en cache que l'utile (le cache est sauvegardé dans le dépôt)
async function espn(url, ttlH, transform = (x) => x) {
  const c = state.cache[url];
  if (c && ttlH != null && now - c.at < ttlH * H) return c.data;
  await sleep(120); espnCalls++;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (PronoFoot perso)' } });
  if (!r.ok) { if (c) return c.data; throw new Error(`ESPN HTTP ${r.status}`); }
  const data = transform(await r.json());
  if (ttlH != null) state.cache[url] = { at: now, data };
  return data;
}
const evList = (lg) => (j) => (j.events || []).map(ev => simplify(ev, lg)).filter(Boolean);

// ---------- The Odds API ----------
async function oddsApi(p, params) {
  const qs = new URLSearchParams({ apiKey: ODDS_KEY, bookmakers: BOOKMAKERS, oddsFormat: 'decimal', dateFormat: 'iso', ...params });
  const r = await fetch(`https://api.the-odds-api.com/v4${p}?${qs}`);
  const rem = r.headers.get('x-requests-remaining');
  if (rem !== null) state.quota = { oddsRemaining: +rem, oddsUsed: +(r.headers.get('x-requests-used') || 0), oddsAt: now };
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`The Odds API HTTP ${r.status}${j && j.message ? ' : ' + j.message : ''}`);
  return j;
}

// ---------- Normalisation ESPN ----------
const num = (s) => (s == null ? null : typeof s === 'object' ? (s.value != null ? +s.value : s.displayValue != null ? +s.displayValue : null) : +s);
const teamOf = (c) => ({ id: String(c.team.id), name: c.team.shortDisplayName || c.team.displayName || c.team.name, full: c.team.displayName, short: c.team.abbreviation, logo: c.team.logo || (c.team.logos && c.team.logos[0] && c.team.logos[0].href) || null });
function statusOf(st) {
  const t = (st && st.type) || {};
  const n = t.name || '';
  if (/POSTPONED/.test(n)) return 'PST';
  if (/CANCEL|ABANDON|FORFEIT/.test(n)) return 'CANC';
  if (t.state === 'pre') return 'NS';
  if (t.state === 'in') return /HALFTIME|HALF_TIME/.test(n) ? 'HT' : 'LIVE';
  if (t.state === 'post') return t.completed ? 'FT' : 'CANC';
  return 'NS';
}
function simplify(ev, league) {
  const comp = ev.competitions && ev.competitions[0];
  if (!comp) return null;
  const h = comp.competitors.find(c => c.homeAway === 'home'), a = comp.competitors.find(c => c.homeAway === 'away');
  if (!h || !a) return null;
  const status = statusOf(comp.status || ev.status);
  return {
    id: String(ev.id), date: ev.date, ts: Date.parse(ev.date), status,
    leagueKey: league.key, leagueName: league.name, slug: league.slug,
    home: teamOf(h), away: teamOf(a),
    goals: { home: status === 'NS' ? null : num(h.score), away: status === 'NS' ? null : num(a.score) },
    venue: comp.venue && comp.venue.fullName || null, city: comp.venue && comp.venue.address && comp.venue.address.city || null,
  };
}

// ---------- Traduction des blessures ----------
const STATUS_FR = [[/out|injured reserve/i, 'Absent'], [/suspen/i, 'Suspendu'], [/doubt|question|day-to-day|probable/i, 'Incertain']];
const REASON_FR = [[/suspen|red card|yellow/i, 'Suspension'], [/hamstring/i, 'Ischio-jambiers'], [/knee|acl|menisc/i, 'Genou'], [/ankle/i, 'Cheville'], [/thigh|quad/i, 'Cuisse'],
  [/calf/i, 'Mollet'], [/groin|adductor/i, 'Adducteurs'], [/muscle/i, 'Muscle'], [/back/i, 'Dos'], [/foot|toe/i, 'Pied'], [/shoulder/i, 'Épaule'], [/hip/i, 'Hanche'],
  [/achilles/i, "Tendon d'Achille"], [/head|concussion/i, 'Tête / commotion'], [/ill|sick/i, 'Maladie'], [/knock/i, 'Coup'], [/fitness/i, 'Condition physique']];
const tr = (list, v) => { for (const [re, t] of list) if (re.test(v || '')) return t; return v || ''; };

// Statistiques de joueur ESPN : on récupère toutes les paires {name, value}, quelle que soit la structure
function statMap(o) {
  const out = {};
  const walk = (x) => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(walk);
    if (typeof x.name === 'string' && (typeof x.value === 'number' || (typeof x.value === 'string' && x.value !== '' && !isNaN(+x.value)))) { if (out[x.name] == null) out[x.name] = +x.value; }
    for (const k of Object.keys(x)) if (typeof x[k] === 'object') walk(x[k]); };
  walk(o); return out;
}

// ---------- Feuilles de match (compos) ----------
const mapPlayer = (p) => ({ name: p.athlete.displayName, short: p.athlete.shortName || p.athlete.displayName, number: p.jersey || null,
  pos: p.position && p.position.abbreviation || null, place: p.formationPlace ? +p.formationPlace : null });
function sheetFromSummary(s) {
  const out = {};
  // Couleurs : celles du roster, sinon celles de l'en-tête du match
  const hc = {};
  for (const c of (s.header && s.header.competitions && s.header.competitions[0] && s.header.competitions[0].competitors) || []) hc[String(c.team.id)] = c.team;
  for (const r of s.rosters || []) {
    if (!r.roster || !r.roster.some(p => p.starter)) continue;
    const ht = hc[String(r.team.id)] || {};
    out[String(r.team.id)] = { formation: r.formation || null, color: r.team.color || ht.color || null, alt: r.team.alternateColor || ht.alternateColor || null,
      xi: r.roster.filter(p => p.starter).map(mapPlayer), subs: r.roster.filter(p => !p.starter).map(mapPlayer) };
  }
  return out;
}
async function pastSheet(slug, id) {
  if (state.sheets[id]) return state.sheets[id];
  const sh = sheetFromSummary(await espn(`${ESPN}/${slug}/summary?event=${id}`, null));
  for (const k of Object.keys(sh)) delete sh[k].subs; // on ne garde que l'essentiel
  state.sheets[id] = sh;
  return sh;
}

// ---------- Forme, classement, analyse ----------
function formStats(teamId, fixtures, n) {
  const list = fixtures.slice(0, n).map(f => {
    const home = f.home.id === teamId;
    const gf = home ? f.goals.home : f.goals.away, ga = home ? f.goals.away : f.goals.home;
    return { id: f.id, date: f.date, home, opp: home ? f.away : f.home, gf, ga, res: gf > ga ? 'V' : gf === ga ? 'N' : 'D', league: f.leagueName, slug: f.slug || null };
  });
  const s = { n: list.length, V: 0, N: 0, D: 0, gf: 0, ga: 0, cleanSheets: 0, btts: 0, over25: 0, list };
  for (const m of list) { s[m.res]++; s.gf += m.gf; s.ga += m.ga; if (m.ga === 0) s.cleanSheets++; if (m.gf > 0 && m.ga > 0) s.btts++; if (m.gf + m.ga > 2.5) s.over25++; }
  return s;
}

function buildTable(finished, standings) {
  const acc = new Map();
  const blank = () => ({ played: 0, win: 0, draw: 0, lose: 0, goals: { for: 0, against: 0 } });
  const get = (t) => { if (!acc.has(t.id)) acc.set(t.id, { team: { id: t.id, name: t.name, logo: t.logo }, all: blank(), home: blank(), away: blank() }); return acc.get(t.id); };
  const add = (o, gf, ga) => { o.played++; o.goals.for += gf; o.goals.against += ga; if (gf > ga) o.win++; else if (gf === ga) o.draw++; else o.lose++; };
  for (const m of finished) {
    if (m.goals.home == null || m.goals.away == null) continue;
    const h = get(m.home), a = get(m.away);
    add(h.all, m.goals.home, m.goals.away); add(h.home, m.goals.home, m.goals.away);
    add(a.all, m.goals.away, m.goals.home); add(a.away, m.goals.away, m.goals.home);
  }
  if (!acc.size) return null;
  const official = new Map((standings || []).map(s => [s.teamId, s]));
  return [...acc.values()].map(x => {
    const o = official.get(x.team.id);
    const gd = x.all.goals.for - x.all.goals.against;
    return { ...x, points: o ? o.points : x.all.win * 3 + x.all.draw, goalsDiff: o && o.gd != null ? o.gd : gd, rank: o ? o.rank : null, playedOfficial: o ? o.played : null };
  }).sort((a, b) => (a.rank && b.rank ? a.rank - b.rank : b.points - a.points || b.goalsDiff - a.goalsDiff))
    .map((r, i) => ({ ...r, rank: r.rank || i + 1 }));
}

function parseStandings(j) {
  const entries = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.standings && Array.isArray(o.standings.entries)) for (const e of o.standings.entries) {
      const st = Object.fromEntries((e.stats || []).map(s => [s.name, s.value]));
      entries.push({ teamId: String(e.team.id), rank: st.rank, points: st.points, played: st.gamesPlayed, gd: st.pointDifferential });
    }
    if (Array.isArray(o.children)) o.children.forEach(walk);
  };
  walk(j);
  return entries;
}

function analysis({ fix, pred, form, rows, h2h, markets, alerts, lineups }) {
  const H_ = fix.home.name, A = fix.away.name;
  const pts = [], risks = [];
  const pct = (x) => Math.round(x * 100) + ' %';
  if (pred) {
    const fav = pred.home > pred.away ? [H_, pred.home] : [A, pred.away];
    pts.push(`${pred.source === 'market' ? 'Les bookmakers voient' : 'Le modèle voit'} ${fav[0]} favori (${pct(fav[1])}), nul ${pct(pred.draw)}.`);
  }
  const f5h = form.home5, f5a = form.away5;
  if (f5h && f5a && f5h.n >= 3 && f5a.n >= 3) {
    const ph = f5h.V * 3 + f5h.N, pa = f5a.V * 3 + f5a.N;
    if (Math.abs(ph - pa) >= 4) {
      const [bt, bs, wt, ws] = ph > pa ? [H_, f5h, A, f5a] : [A, f5a, H_, f5h];
      pts.push(`Dynamique : ${bt} ${bs.V}V ${bs.N}N ${bs.D}D sur ${bs.n} matchs, contre ${ws.V}V ${ws.N}N ${ws.D}D pour ${wt}.`);
    }
  }
  if (rows.home && rows.away && rows.home.home.played >= 3 && rows.away.away.played >= 3) {
    const hh = rows.home.home, aa = rows.away.away;
    pts.push(`À domicile, ${H_} : ${hh.win}V ${hh.draw}N ${hh.lose}D ; à l'extérieur, ${A} : ${aa.win}V ${aa.draw}N ${aa.lose}D.`);
  }
  const f10h = form.home10, f10a = form.away10;
  if (f10h && f10a && f10h.n >= 5 && f10a.n >= 5) {
    const o = (f10h.over25 + f10a.over25) / (f10h.n + f10a.n), b = (f10h.btts + f10a.btts) / (f10h.n + f10a.n);
    if (o >= 0.6 || o <= 0.35) pts.push(`Buts : ${pct(o)} de leurs 10 derniers matchs à +2,5, ${pct(b)} avec les deux équipes qui marquent.`);
  }
  if (alerts.length) risks.push(`Absences : ${alerts.slice(0, 3).map(a => a.name).join(', ')}${alerts.length > 3 ? '…' : ''} (voir l'encadré Absences).`);
  if (pred && pred.reliability === 'faible') risks.push(`Fiabilité faible : ${pred.reliabilityReason}.`);
  if (h2h && h2h.length >= 3 && pred) {
    const fav = pred.home > pred.away ? fix.home.id : fix.away.id;
    const favWins = h2h.filter(m => (m.home.id === fav && m.goals.home > m.goals.away) || (m.away.id === fav && m.goals.away > m.goals.home)).length;
    if (favWins / h2h.length < 0.3) risks.push(`Face-à-face : le favori du modèle n'a gagné que ${favWins} des ${h2h.length} derniers duels.`);
  }
  const m1 = markets && markets.find(m => m.market === 'h2h');
  if (m1) {
    const big = m1.outcomes.filter(o => o.model != null && o.marketAvg != null && Math.abs(o.model - o.marketAvg) >= 0.08);
    if (big.length) risks.push(`Gros écart modèle/marché (${big.map(o => o.label.replace(/^[12N] · /, '')).join(', ')}) : le marché sait peut-être quelque chose (absence, rotation).`);
  }
  if (!lineups || !lineups.available) risks.push('Compos pas encore publiées : revérifie ≈ 1 h avant le match.');
  return [...pts.slice(0, 3).map(t => ({ type: 'plus', text: t })), ...risks.slice(0, 2).map(t => ({ type: 'risk', text: t }))];
}

// Retrouve les buts attendus (Poisson) qui reproduisent des probabilités 1N2 (+ plus de 2,5 buts si connu)
function fitLambdas(P, pOver) {
  let best = null;
  for (let lh = 0.2; lh <= 4.01; lh += 0.05) for (let la = 0.2; la <= 4.01; la += 0.05) {
    const sm = model.summary(model.scoreMatrix(lh, la), lh, la);
    let err = (sm.home - P.home) ** 2 + (sm.draw - P.draw) ** 2 + (sm.away - P.away) ** 2;
    if (pOver != null) err += (sm.over25 - pOver) ** 2;
    if (!best || err < best.err) best = { err, lh, la };
  }
  return best;
}
function pronoFrom(probs, matrix) {
  const side = ['home', 'draw', 'away'].reduce((a, k) => (probs[k] > probs[a] ? k : a), 'home');
  let best = null;
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
    const o = i > j ? 'home' : i === j ? 'draw' : 'away';
    if (o === side && (!best || matrix[i][j] > best.p)) best = { s: `${i}-${j}`, p: matrix[i][j] };
  }
  return { side, prob: probs[side], score: best.s, scoreProb: best.p };
}

// ---------- Budget des cotes ----------
function oddsBudgetToday() {
  const rem = state.quota.oddsRemaining;
  const d = new Date(now);
  const daysLeft = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) - now;
  const days = Math.max(1, daysLeft / 864e5);
  const today = ymd(now);
  if (state.odds.day !== today) { state.odds.day = today; state.odds.spentToday = 0; }
  if (rem == null) return 6; // première utilisation : petit budget prudent
  // Plafond fixe de 500/30 par jour : on ne connaît pas la date de remise à zéro du compteur
  const cap = Math.floor(ODDS_MONTHLY / 30);
  return Math.max(0, Math.min(cap, Math.floor((rem - ODDS_RESERVE) / days)) - state.odds.spentToday);
}

// ---------- Programme principal ----------
async function run() {
  const full = now - (state.lastFull || 0) > 2 * H;
  const prevList = readJSON('matches.json', { matches: [] });
  const predictions = readJSON('predictions.json', {});
  for (const p of Object.values(predictions)) {
    if (p.prono && p.prono.score) continue;
    const m = p.model;
    if (!m || m.home == null || m.draw == null || m.away == null) continue;
    const fit = m.xgHome != null && m.xgAway != null ? { lh: m.xgHome, la: m.xgAway } : fitLambdas(m, m.over25);
    p.prono = { ...pronoFrom(m, model.scoreMatrix(fit.lh, fit.la)), recalculated: true };
  }
  const outMatches = [];
  const leagueData = [];

  // 1) Calendrier : aujourd'hui → J+7 (complet toutes les 2 h), sinon hier → demain
  for (const lg of LEAGUES) {
    const days = full ? [-1, 0, 1, 2, 3, 4, 5, 6, 7] : [-1, 0, 1];
    const fixtures = new Map();
    let ok = 0;
    for (const dd of days) {
      const day = ymd(now + dd * 864e5);
      const ttl = dd <= 1 ? 0.1 : 2;
      try {
        const list = await espn(`${ESPN}/${lg.slug}/scoreboard?dates=${day}`, ttl, evList(lg));
        for (const f of list) fixtures.set(f.id, f);
        ok++;
      } catch (e) { /* jour sans données */ }
    }
    if (!ok) errors.push(`${lg.name} – calendrier : ESPN indisponible`);
    // On garde les matchs connus des jours non rechargés
    const sig = (m) => `${m.home.name}|${m.away.name}|${m.ts}`;
    const known = new Set([...fixtures.values()].map(sig));
    for (const m of prevList.matches) if (m.leagueKey === lg.key && !fixtures.has(m.id) && !known.has(sig(m)) && /^\d{6,}$/.test(m.id) && String(m.id).length > 6 && m.ts > now - 3 * 864e5) fixtures.set(m.id, m);
    leagueData.push({ lg, fixtures: [...fixtures.values()] });
  }

  // 2) Cotes (budget réparti sur le mois)
  if (ODDS_KEY) {
    let budget = oddsBudgetToday();
    var budgetSkipped = [];
    const order = leagueData.map(d => ({ d, next: Math.min(...d.fixtures.filter(f => f.status === 'NS' && f.ts > now).map(f => f.ts), Infinity) }))
      .filter(x => x.next < now + 36 * H).sort((a, b) => a.next - b.next);
    for (const { d, next } of order) {
      const c = state.odds.list[d.lg.oddsKey];
      const age = c ? now - c.at : Infinity;
      const need = !c || age > 12 * H || (next - now < 6 * H && age > 4 * H);
      if (!need) continue;
      if (budget < 2) { budgetSkipped.push(d.lg.name); continue; }
      try {
        const evs = await oddsApi(`/sports/${d.lg.oddsKey}/odds`, { markets: 'h2h,totals' });
        state.odds.list[d.lg.oddsKey] = { at: now, data: evs };
        budget -= 2; state.odds.spentToday = (state.odds.spentToday || 0) + 2;
      } catch (e) { errors.push(`Cotes ${d.lg.name} : ${e.message}`); }
    }
    if (budgetSkipped.length) errors.push(`Budget gratuit du jour atteint : cotes de ${budgetSkipped.join(', ')} relevées plus tard (dernières cotes conservées)`);
  } else errors.push('Clé The Odds API absente (secret ODDS_API_KEY)');

  // 3) Détail par match (7 prochains jours + matchs en cours / juste terminés)
  const leagueTables = {}, teamLeague = {};
  const teamHist = {}; // équipe -> matchs terminés (toutes compétitions suivies, avec la bonne compétition)
  for (const { lg, fixtures } of leagueData) {
    const window = fixtures.filter(f => f.ts > now - 3 * 864e5 && f.ts < now + 8 * 864e5);
    const upcoming = window.filter(f => f.ts > now - 3 * H && f.ts < now + 7 * 864e5);
    const teamIds = new Set(upcoming.flatMap(f => [f.home.id, f.away.id]));

    // Résultats de la saison dans cette compétition (union des calendriers d'équipes)
    const finishedMap = new Map();
    const allComps = {};
    for (const tid of teamIds) {
      try {
        const list = await espn(`${ESPN}/${lg.slug}/teams/${tid}/schedule`, 12, (j) => evList(lg)(j).filter(f => f.status === 'FT'));
        for (const f of list) finishedMap.set(f.id, f);
      } catch { /* ignoré */ }
      try {
        allComps[tid] = await espn(`${ESPN}/all/teams/${tid}/schedule`, 6, (j) => (j.events || [])
          .map(ev => simplify(ev, { key: 'all', name: (ev.league && ev.league.name) || (ev.seasonType && ev.seasonType.name) || '', slug: null }))
          .filter(f => f && f.status === 'FT').sort((a, b) => b.ts - a.ts).slice(0, 12));
      } catch { allComps[tid] = null; }
    }
    for (const f of fixtures) if (f.status === 'FT') finishedMap.set(f.id, f);
    const finished = [...finishedMap.values()].sort((a, b) => b.ts - a.ts);
    for (const m of finished) for (const t of [m.home.id, m.away.id]) { (teamHist[t] = teamHist[t] || new Map()).set(m.id, m); }
    // Tous les matchs connus d'une équipe, du plus récent au plus ancien
    const allOf = (tid) => {
      const mp = new Map();
      for (const m of allComps[tid] || []) mp.set(m.id, m);
      for (const m of (teamHist[tid] ? teamHist[tid].values() : [])) mp.set(m.id, m); // priorité aux versions avec la compétition connue
      return [...mp.values()].sort((a, b) => b.ts - a.ts);
    };
    let standings = null;
    try { standings = await espn(`https://site.api.espn.com/apis/v2/sports/soccer/${lg.slug}/standings`, 6, parseStandings); } catch { /* ignoré */ }
    const table = buildTable(finished, standings);
    if (table && !lg.cup && !['ucl', 'uel', 'uecl'].includes(lg.key)) { leagueTables[lg.key] = table; for (const r of table) teamLeague[r.team.id] = lg.key; }

    const oddsEvents = (state.odds.list[lg.oddsKey] && state.odds.list[lg.oddsKey].data) || [];
    const oddsAt = state.odds.list[lg.oddsKey] && state.odds.list[lg.oddsKey].at;
    const { map } = odds.matchEvents(window.map(f => ({ ...f, home: { ...f.home, short: f.home.full }, away: { ...f.away, short: f.away.full } })), oddsEvents);

    for (const f of window) {
      const ev = map.get(f.id);
      const errs = {};
      const pastOf = (tid) => allOf(tid).filter(m => m.ts < f.ts && m.id !== f.id);
      const ph = pastOf(f.home.id), pa = pastOf(f.away.id);
      const form = { home5: formStats(f.home.id, ph, 5), home10: formStats(f.home.id, ph, 10), away5: formStats(f.away.id, pa, 5), away10: formStats(f.away.id, pa, 10) };
      const rows = { home: table && table.find(r => r.team.id === f.home.id), away: table && table.find(r => r.team.id === f.away.id) };
      // Coupes et Europe : le bilan « cette saison » vient du championnat de l'équipe (plus parlant que 1 ou 2 matchs de coupe)
      if (lg.cup || ['ucl', 'uel', 'uecl'].includes(lg.key)) {
        for (const k of ['home', 'away']) {
          const lk = teamLeague[f[k].id];
          const r = lk && leagueTables[lk] && leagueTables[lk].find(x => x.team.id === f[k].id);
          rows[k + 'Season'] = r ? { home: r.home, away: r.away, all: r.all, league: ALL[lk].name } : null;
        }
      }
      const h2h = finished.filter(m => (m.home.id === f.home.id && m.away.id === f.away.id) || (m.home.id === f.away.id && m.away.id === f.home.id)).slice(0, 10);

      // Modèle
      let pred = null, matrix = null;
      if (table && !lg.cup) {
        const lam = model.computeLambdas({ table, homeId: f.home.id, awayId: f.away.id,
          homeForm: { n: form.home10.n, gf: form.home10.gf, ga: form.home10.ga }, awayForm: { n: form.away10.n, gf: form.away10.gf, ga: form.away10.ga } });
        if (lam.error) errs.model = lam.error;
        else { matrix = model.scoreMatrix(lam.lh, lam.la); pred = { ...model.summary(matrix, lam.lh, lam.la), reliability: lam.reliability, reliabilityReason: lam.reliabilityReason }; }
      } else errs.model = 'Pas encore assez de résultats dans cette compétition';
      // Coupes : on n'utilise le modèle que si les deux équipes jouent dans le même championnat suivi
      if (lg.cup && !pred) {
        const lk = teamLeague[f.home.id];
        if (lk && lk === teamLeague[f.away.id]) {
          const lam = model.computeLambdas({ table: leagueTables[lk], homeId: f.home.id, awayId: f.away.id,
            homeForm: { n: form.home10.n, gf: form.home10.gf, ga: form.home10.ga }, awayForm: { n: form.away10.n, gf: form.away10.gf, ga: form.away10.ga } });
          if (!lam.error) {
            matrix = model.scoreMatrix(lam.lh, lam.la);
            pred = { ...model.summary(matrix, lam.lh, lam.la), reliability: lam.reliability === 'fort' ? 'moyen' : lam.reliability,
              reliabilityReason: `match de coupe : calcul basé sur le championnat des deux équipes (${ALL[lk].name}), la rotation en coupe n'est pas prise en compte` };
            delete errs.model;
          }
        } else errs.model = 'équipes de divisions différentes (ou championnat non suivi) : pas de calcul fiable possible, fie-toi aux cotes et aux compos';
      }


      // Prono : issue la plus probable + score le plus probable cohérent avec cette issue
      const setProno = () => {
        const side = ['home', 'draw', 'away'].reduce((a, k) => (pred[k] > pred[a] ? k : a), 'home');
        let best = null;
        for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
          const o = i > j ? 'home' : i === j ? 'draw' : 'away';
          if (o === side && (!best || matrix[i][j] > best.p)) best = { s: `${i}-${j}`, p: matrix[i][j] };
        }
        pred.prono = { side, prob: pred[side], score: best.s, scoreProb: best.p };
      };
      if (pred && matrix) setProno();

      // Cotes
      let markets = [];
      if (ev) {
        markets = odds.buildMarkets(ev);
        for (const m of markets) for (const o of m.outcomes) {
          o.model = matrix ? model.outcomeProb(matrix, m.market, o) : null;
          o.edge = o.model != null && o.marketAvg != null ? o.model - o.marketAvg : null;
          o.ev = o.model != null && o.best ? o.model * o.best.price - 1 : null;
        }
      } else errs.odds = oddsEvents.length ? 'Match non trouvé chez les bookmakers' : 'Cotes pas encore relevées';

      // Pas de modèle possible (coupe entre divisions différentes…) : prono tiré des cotes des bookmakers.
      // On cherche les buts attendus (Poisson) qui reproduisent au mieux le 1N2 et le plus/moins 2,5 du marché.
      if (!pred && markets.length) {
        const mh = markets.find(x => x.market === 'h2h');
        const get = (side) => { const o = mh && mh.outcomes.find(x => x.side === side); return o ? o.marketAvg : null; };
        const P = { home: get('home'), draw: get('draw'), away: get('away') };
        const tot = markets.find(x => x.market === 'totals' && x.line === 2.5);
        const pOver = tot && (tot.outcomes.find(o => o.side === 'over') || {}).marketAvg;
        if (P.home != null && P.draw != null && P.away != null) {
          let bestFit = null;
          for (let lh = 0.2; lh <= 4.01; lh += 0.05) for (let la = 0.2; la <= 4.01; la += 0.05) {
            const sm = model.summary(model.scoreMatrix(lh, la), lh, la);
            let err = (sm.home - P.home) ** 2 + (sm.draw - P.draw) ** 2 + (sm.away - P.away) ** 2;
            if (pOver != null) err += (sm.over25 - pOver) ** 2;
            if (!bestFit || err < bestFit.err) bestFit = { err, lh, la };
          }
          matrix = model.scoreMatrix(bestFit.lh, bestFit.la);
          pred = { ...model.summary(matrix, bestFit.lh, bestFit.la), reliability: 'marché', source: 'market',
            reliabilityReason: 'prono basé sur les cotes des bookmakers (pas de calcul propre possible pour ce match)' };
          setProno();
          // pas de comparaison modèle/marché ici (ce serait le marché contre lui-même)
        }
      }

      // Compos officielles : à partir de H-100 min et jusqu'à 3 h après le coup d'envoi
      const prevDetail = readJSON(`match/${f.id}.json`, null);
      let lineups = prevDetail && prevDetail.lineups && prevDetail.lineups.available ? prevDetail.lineups : { available: false };
      const inWindow = f.ts - now < 100 * 60e3 && now - f.ts < 3 * H;
      if (!lineups.available && inWindow) {
        try {
          const sh = sheetFromSummary(await espn(`${ESPN}/${lg.slug}/summary?event=${f.id}`, null));
          if (sh[f.home.id] && sh[f.away.id]) {
            lineups = { available: true, checkedAt: now, teams: [f.home, f.away].map(t => ({ teamId: t.id, name: t.name, ...sh[t.id], startXI: sh[t.id].xi, xi: undefined })) };
          } else lineups = { available: false, checkedAt: now };
        } catch (e) { lineups = { available: false, error: 'Compos : ' + e.message }; }
      }

      // Dernières compos de chaque équipe dans cette compétition (pour la compo probable et les titulaires habituels)
      const history = {};
      if (f.status === 'NS' || lineups.available) {
        for (const t of [f.home, f.away]) {
          const last3 = allOf(t.id).filter(m => m.slug && m.ts < f.ts && m.id !== f.id).slice(0, 3);
          history[t.id] = [];
          for (const m of last3) {
            try { const sh = await pastSheet(m.slug, m.id); if (sh[t.id]) history[t.id].push({ m, sheet: sh[t.id] }); } catch { /* ignoré */ }
          }
        }
      }

      // Titulaires habituels absents
      if (lineups.available) {
        for (const t of lineups.teams) {
          const hist = history[t.teamId] || [];
          const count = {};
          for (const h of hist) for (const p of h.sheet.xi) count[p.name] = (count[p.name] || 0) + 1;
          const xi = new Set(t.startXI.map(p => p.name)), bench = new Set((t.subs || []).map(p => p.name));
          t.missingRegulars = hist.length >= 2 ? Object.entries(count).filter(([n, c]) => c >= 2 && !xi.has(n)).map(([n, c]) => ({ name: n, starts: c, of: hist.length, status: bench.has(n) ? 'remplaçant' : 'absent du groupe' })) : [];
        }
      }

      // Blessés (ESPN, effectif de l'équipe) pour les matchs des 4 prochains jours
      const playersByTeam = {};
      let injuries = prevDetail && prevDetail.injuries || null;
      if (f.status === 'NS' && f.ts - now < 4 * 864e5) {
        injuries = [];
        let okInj = false;
        for (const tm of [f.home, f.away]) {
          try {
            const r = await espn(`${ESPN}/${lg.slug}/teams/${tm.id}/roster#v2`, 3, (j) => ({
              inj: (j.athletes || []).flatMap(a => (a.injuries || []).map(inj => ({
                player: a.displayName, status: tr(STATUS_FR, inj.status || (inj.type && inj.type.description)) || 'Indisponible',
                reason: tr(REASON_FR, (inj.details && (inj.details.type || inj.details.detail)) || (inj.type && inj.type.name)), date: inj.date || null }))),
              players: (j.athletes || []).map(a => { const st = statMap(a.statistics);
                return { name: a.displayName, short: a.shortName || a.displayName, pos: a.position && a.position.abbreviation || null,
                  g: st.totalGoals ?? st.goals ?? null, a: st.goalAssists ?? st.assists ?? null, apps: st.appearances ?? st.gamesPlayed ?? null, starts: st.starts ?? st.gamesStarted ?? null }; })
                .filter(p => p.g != null || p.a != null),
            }));
            okInj = true;
            for (const x of (Array.isArray(r) ? r : r.inj)) injuries.push({ teamId: tm.id, ...x });
            if (!Array.isArray(r)) (playersByTeam[tm.id] = r.players);
          } catch { /* ignoré */ }
        }
        if (!okInj) injuries = null;
      }

      // Joueurs (pour le simulateur : buteur / passeur / décisif)
      let players = prevDetail && prevDetail.players || null;
      if (Object.keys(playersByTeam).length) players = playersByTeam;

      // Compo probable = dernière compo dans la compétition, sans les joueurs déclarés absents
      let probable = null;
      if (!lineups.available && f.status === 'NS') {
        const out = new Set((injuries || []).filter(x => x.status === 'Absent' || x.status === 'Suspendu').map(x => x.player));
        const teams = [f.home, f.away].map(t => {
          const h = (history[t.id] || [])[0];
          if (!h) return null;
          const opp = h.m.home.id === t.id ? h.m.away.name : h.m.home.name;
          return { teamId: t.id, name: t.name, formation: h.sheet.formation, color: h.sheet.color, alt: h.sheet.alt,
            startXI: h.sheet.xi.map(p => ({ ...p, out: out.has(p.name) })), basedOn: { date: h.m.date, opp } };
        });
        if (teams.some(Boolean)) probable = { teams };
      }
      if (lineups.available) lineups.teams.forEach(t => { const h = (history[t.teamId] || [])[0]; if (h && !t.color) { t.color = h.sheet.color; t.alt = h.sheet.alt; } });

      const alerts = [];
      for (const x of injuries || []) alerts.push({ name: x.player });
      if (lineups.available) for (const t of lineups.teams) for (const p of t.missingRegulars || []) alerts.push({ name: p.name });

      // « Pari à prendre » : cote intéressante ET risque limité (critères stricts, jamais une garantie)
      let pick = null;
      if (pred && pred.source !== 'market' && f.status === 'NS' && pred.reliability !== 'faible' && alerts.length < 4) {
        for (const m of markets) {
          if (!['h2h', 'totals', 'btts', 'double_chance', 'draw_no_bet'].includes(m.market)) continue;
          for (const o of m.outcomes) {
            const wx = o.books.find(b => b.key === 'winamax_fr');
            const price = wx ? wx.price : null;
            if (!price || o.model == null || o.marketAvg == null) continue;
            const evv = o.model * price - 1;
            if (o.model >= 0.5 && o.edge >= 0.04 && price >= 1.4 && price <= 2.6 && evv >= 0.05 && (!pick || evv > pick.ev)) {
              pick = { market: m.label, label: o.label.replace(/^[12N] · /, ''), price, model: o.model, marketAvg: o.marketAvg, edge: o.edge, ev: evv };
            }
          }
        }
      }

      writeJSON(`match/${f.id}.json`, {
        fixture: f, standings: table && table.map(r => ({ rank: r.rank, team: r.team, points: r.points, goalsDiff: r.goalsDiff, all: r.all, home: r.home, away: r.away })), rows, form, h2h, prediction: pred, markets, errors: errs,
        oddsMeta: ev && oddsAt ? { cachedAt: oddsAt } : null, lineups, probable, injuries, pick, players,
        analysis: analysis({ fix: f, pred, form, rows, h2h, markets, alerts, lineups }), generatedAt: now,
      });

      // Historique des prédictions (figé au coup d'envoi)
      if (pred && f.status === 'NS' && f.ts > now) {
        const m = markets.find(x => x.market === 'h2h');
        const mk = (side) => { const o = m && m.outcomes.find(x => x.side === side); return o ? { avg: o.marketAvg, winamax: (o.books.find(b => b.key === 'winamax_fr') || {}).fair ?? null } : null; };
        const prev = predictions[f.id] || {};
        predictions[f.id] = { ...prev, id: f.id, leagueKey: lg.key, date: f.date, ts: f.ts, home: f.home.name, away: f.away.name,
          model: { home: pred.home, draw: pred.draw, away: pred.away, over25: pred.over25, btts: pred.btts },
          prono: pred.prono || null, source: pred.source || 'model',
          odds: (() => { // cotes Winamax au moment du prono (pour le « ticket »)
            const wx = (mk, side, line) => { const m2 = markets.find(x => x.market === mk && (line == null || x.line === line)); const o = m2 && m2.outcomes.find(x => x.side === side); const b = o && o.books.find(b => b.key === 'winamax_fr'); return b ? b.price : null; };
            const o = { home: wx('h2h', 'home'), draw: wx('h2h', 'draw'), away: wx('h2h', 'away'), over25: wx('totals', 'over', 2.5), under25: wx('totals', 'under', 2.5), bttsYes: wx('btts', 'yes'), bttsNo: wx('btts', 'no') };
            for (const k of Object.keys(o)) if (o[k] == null && prev.odds && prev.odds[k] != null) o[k] = prev.odds[k];
            return o; })(),
          market: m ? { home: mk('home'), draw: mk('draw'), away: mk('away') } : (prev.market || null), reliability: pred.reliability, savedAt: now };
      }
      const h2hM = markets.find(x => x.market === 'h2h');
      outMatches.push({
        id: f.id, date: f.date, ts: f.ts, status: f.status, leagueKey: lg.key, leagueName: lg.name, slug: lg.slug, home: f.home, away: f.away, goals: f.goals,
        hasWinamax: !!(ev && ev.bookmakers.some(b => b.key === 'winamax_fr')), oddsChecked: !!oddsAt, odds: ev ? odds.h2hSummary(ev) : null,
        value: !!(pred && pred.reliability !== 'faible' && h2hM && h2hM.outcomes.some(o => o.edge != null && o.edge >= 0.05)), pick, alerts: alerts.length, lineups: !!lineups.available,
      });
    }

    // Résolution des prédictions
    for (const p of Object.values(predictions)) {
      if (p.result || p.leagueKey !== lg.key) continue;
      const m = finishedMap.get(String(p.id)) || fixtures.find(x => x.id === String(p.id));
      if (!m) continue;
      if (m.status === 'FT' && m.goals.home != null) p.result = { home: m.goals.home, away: m.goals.away };
      else if (['PST', 'CANC'].includes(m.status) && m.ts < now - 864e5) p.result = { void: true };
    }
  }

  // Nettoyage
  for (const k of Object.keys(state.cache)) if (now - state.cache[k].at > 3 * 864e5) delete state.cache[k];
  state.sheets = Object.fromEntries(Object.entries(state.sheets).slice(-300));
  for (const k of Object.keys(state.odds.list)) if (now - state.odds.list[k].at > 3 * 864e5) delete state.odds.list[k];
  const keep = new Set(outMatches.map(m => String(m.id)));
  const dir = path.join(OUT, 'match');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) { const id = f.replace('.json', ''); if (!keep.has(id)) fs.unlinkSync(path.join(dir, f)); }
  for (const f of ['_state.json']) if (fs.existsSync(path.join(OUT, f))) fs.unlinkSync(path.join(OUT, f)); // ancien format

  if (full) state.lastFull = now;
  { const seen = new Set(); for (let i = outMatches.length - 1; i >= 0; i--) { const k = `${outMatches[i].home.name}|${outMatches[i].away.name}|${outMatches[i].ts}`; if (seen.has(k)) outMatches.splice(i, 1); else seen.add(k); } }
  outMatches.sort((a, b) => a.ts - b.ts);
  // Vérifie qu'ESPN autorise les requêtes directes depuis le navigateur (CORS)
  let cors = null;
  try { const r = await fetch(`${ESPN}/eng.1/scoreboard`, { headers: { Origin: 'https://example.github.io' } }); cors = r.headers.get('access-control-allow-origin'); } catch { /* ignoré */ }
  writeJSON('matches.json', { espnCors: cors, matches: outMatches, leagues: LEAGUES.map(l => ({ key: l.key, name: l.name, short: l.short, emoji: l.emoji, cup: !!l.cup })), errors: [...new Set(errors)], updatedAt: now, quota: state.quota, bookmakers: BOOKMAKERS.split(',') });
  writeJSON('predictions.json', predictions);
  writeJSON('_espn_state.json', state);
  console.log(`OK : ${outMatches.length} matchs, ${espnCalls} appels ESPN, ${errors.length} erreur(s)`, errors);
}

run().catch(e => { console.error(e); process.exit(1); });
