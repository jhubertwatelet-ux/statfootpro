'use strict';
// Traitement des cotes The Odds API : identification des issues, probabilités sans marge, correspondance avec API-Football.

const BOOK_NAMES = { winamax_fr: 'Winamax', unibet_fr: 'Unibet', betclic_fr: 'Betclic', pmu_fr: 'PMU', netbet_fr: 'NetBet' };

const MARKET_LABELS = {
  h2h: '1N2', h2h_3_way: '1N2 (3 issues)', totals: 'Plus/Moins de buts', alternate_totals: 'Plus/Moins de buts (autres lignes)',
  btts: 'Les deux équipes marquent', draw_no_bet: 'Remboursé si match nul', double_chance: 'Double chance',
  spreads: 'Handicap', alternate_spreads: 'Handicap (autres lignes)', team_totals: 'Buts par équipe',
  alternate_team_totals: 'Buts par équipe (autres lignes)', h2h_h1: '1N2 1re mi-temps', totals_h1: 'Plus/Moins 1re mi-temps',
};

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(fc|sc|ac|as|rc|ogc|aj|sco|losc|ss|ssc|cf|afc|club|de|du|la|le|1|calcio|sv|vfb|vfl|tsg|bv|fk)\b/g, ' ')
    .replace(/\bsaint\b/g, 'st').replace(/\bolympique\b/g, 'olympique').replace(/\s+/g, ' ').trim();
}

const ALIASES = {
  'paris st germain': ['psg', 'paris st germain'], 'olympique lyonnais': ['lyon'], 'olympique marseille': ['marseille'],
  'stade rennais': ['rennes'], 'stade brestois 29': ['brest'], 'stade brestois': ['brest'], 'lille': ['lille', 'losc lille'],
};

function variants(name) {
  const n = norm(name);
  const v = new Set([n]);
  for (const [k, al] of Object.entries(ALIASES)) if (n === k || al.includes(n)) { v.add(k); al.forEach(a => v.add(a)); }
  return [...v];
}

function trigrams(s) { const t = new Set(); const x = `  ${s} `; for (let i = 0; i < x.length - 2; i++) t.add(x.slice(i, i + 3)); return t; }

function sim(a, b) {
  let best = 0;
  for (const x of variants(a)) for (const y of variants(b)) {
    if (!x || !y) continue;
    if (x === y) return 1;
    if (x.includes(y) || y.includes(x)) { best = Math.max(best, 0.9); continue; }
    const tx = trigrams(x), ty = trigrams(y);
    let inter = 0; for (const g of tx) if (ty.has(g)) inter++;
    best = Math.max(best, (2 * inter) / (tx.size + ty.size));
  }
  return best;
}

/** Associe chaque événement de cotes à un match API-Football (même horaire ±3 h + noms proches). */
function matchEvents(fixtures, events) {
  const map = new Map(); // fixtureId -> event
  const used = new Set();
  const candidates = [];
  for (const f of fixtures) {
    const ft = new Date(f.date).getTime();
    for (const e of events) {
      const et = new Date(e.commence_time).getTime();
      if (Math.abs(et - ft) > 3 * 3600e3) continue;
      const best = (t, n) => Math.max(sim(t.name, n), t.short ? sim(t.short, n) : 0);
      const s = best(f.home, e.home_team) + best(f.away, e.away_team);
      if (s >= 1.0) candidates.push({ f, e, s });
    }
  }
  candidates.sort((a, b) => b.s - a.s);
  for (const c of candidates) {
    if (map.has(c.f.id) || used.has(c.e.id)) continue;
    map.set(c.f.id, c.e); used.add(c.e.id);
  }
  return { map, unmatched: events.filter(e => !used.has(e.id)) };
}

function sideOf(name, ev) {
  const n = String(name || '');
  const l = n.toLowerCase();
  if (l === 'draw') return 'draw';
  if (l === 'over') return 'over';
  if (l === 'under') return 'under';
  if (l === 'yes') return 'yes';
  if (l === 'no') return 'no';
  if (n === ev.home_team) return 'home';
  if (n === ev.away_team) return 'away';
  // Double chance : "Équipe A or Draw", "A/B", etc.
  const parts = n.split(/\s+or\s+|\s*\/\s*|\s+ou\s+/i);
  if (parts.length === 2) {
    const s = parts.map(p => (p.trim().toLowerCase() === 'draw' ? 'draw' : p.trim() === ev.home_team ? 'home' : p.trim() === ev.away_team ? 'away' : null));
    if (s[0] && s[1]) {
      const set = new Set(s);
      if (set.has('home') && set.has('draw')) return 'home_draw';
      if (set.has('draw') && set.has('away')) return 'draw_away';
      if (set.has('home') && set.has('away')) return 'home_away';
    }
  }
  return null;
}

function labelOf(side, name, point, ev, market) {
  const pt = point != null ? ` ${point > 0 && /spreads/.test(market) ? '+' : ''}${point}` : '';
  switch (side) {
    case 'home': return (market === 'h2h' || market === 'h2h_3_way' ? '1 · ' : '') + ev.home_team + pt;
    case 'away': return (market === 'h2h' || market === 'h2h_3_way' ? '2 · ' : '') + ev.away_team + pt;
    case 'draw': return 'N · Match nul';
    case 'over': return 'Plus de' + pt;
    case 'under': return 'Moins de' + pt;
    case 'yes': return 'Oui';
    case 'no': return 'Non';
    case 'home_draw': return '1N';
    case 'draw_away': return 'N2';
    case 'home_away': return '12';
    default: return name + pt;
  }
}

const SIDE_ORDER = ['home', 'home_draw', 'draw', 'home_away', 'draw_away', 'away', 'over', 'under', 'yes', 'no'];

/**
 * Construit les marchés : pour chaque issue, la cote de chaque bookmaker et sa probabilité sans marge
 * (1/cote normalisée sur les issues du même marché chez le même bookmaker), la moyenne et la meilleure cote.
 */
function buildMarkets(ev) {
  const groups = new Map(); // gkey -> { market, line, desc, outcomes: Map(okey -> {...}) }
  for (const bk of ev.bookmakers || []) {
    for (const mk of bk.markets || []) {
      // regroupement des issues complémentaires chez ce bookmaker
      const local = new Map();
      for (const o of mk.outcomes || []) {
        const teamSide = o.description ? (o.description === ev.home_team ? 'home' : o.description === ev.away_team ? 'away' : null) : null;
        const line = o.point != null ? Math.abs(o.point) : null;
        const gk = `${mk.key}|${o.description || ''}|${line ?? ''}`;
        if (!local.has(gk)) local.set(gk, []);
        local.get(gk).push({ ...o, teamSide });
      }
      for (const [gk, outs] of local) {
        // Double chance : les 3 issues se recouvrent et totalisent 200 %
        const target = mk.key === 'double_chance' ? 2 : 1;
        const inv = outs.reduce((s, o) => s + (o.price > 1 ? 1 / o.price : 0), 0) / target;
        const complete = outs.length >= (target === 2 ? 3 : 2) && inv > 0;
        if (!groups.has(gk)) groups.set(gk, { market: mk.key, desc: outs[0].description || null, teamSide: outs[0].teamSide, line: outs[0].point != null ? Math.abs(outs[0].point) : null, outcomes: new Map() });
        const g = groups.get(gk);
        for (const o of outs) {
          const side = sideOf(o.name, ev);
          const ok = `${o.name}|${o.point ?? ''}`;
          if (!g.outcomes.has(ok)) g.outcomes.set(ok, { name: o.name, side, point: o.point ?? null, team: o.teamSide, label: (o.description ? o.description + ' · ' : '') + labelOf(side, o.name, o.point, ev, mk.key), books: [] });
          g.outcomes.get(ok).books.push({
            key: bk.key, name: BOOK_NAMES[bk.key] || bk.title, price: o.price,
            fair: complete ? (1 / o.price) / inv : null,
            margin: complete ? inv - 1 : null, updated: mk.last_update || bk.last_update,
          });
        }
      }
    }
  }
  const out = [];
  for (const g of groups.values()) {
    const outcomes = [...g.outcomes.values()].map(o => {
      const fairs = o.books.map(b => b.fair).filter(x => x != null);
      const best = o.books.reduce((a, b) => (b.price > (a ? a.price : 0) ? b : a), null);
      return { ...o, marketAvg: fairs.length ? fairs.reduce((a, b) => a + b, 0) / fairs.length : null, best };
    });
    outcomes.sort((a, b) => SIDE_ORDER.indexOf(a.side) - SIDE_ORDER.indexOf(b.side) || (a.point ?? 0) - (b.point ?? 0));
    out.push({ market: g.market, label: MARKET_LABELS[g.market] || g.market, line: g.line, desc: g.desc, outcomes });
  }
  const mo = Object.keys(MARKET_LABELS);
  out.sort((a, b) => (mo.indexOf(a.market) + 1 || 99) - (mo.indexOf(b.market) + 1 || 99) || (a.desc || '').localeCompare(b.desc || '') || (a.line ?? 0) - (b.line ?? 0));
  return out;
}

/** Résumé 1N2 pour la liste : cote Winamax + meilleure cote + probas marché. */
function h2hSummary(ev) {
  const markets = buildMarkets({ ...ev, bookmakers: (ev.bookmakers || []).map(b => ({ ...b, markets: b.markets.filter(m => m.key === 'h2h') })) });
  const m = markets.find(x => x.market === 'h2h');
  if (!m) return null;
  const pick = (side) => {
    const o = m.outcomes.find(x => x.side === side);
    if (!o) return null;
    const w = o.books.find(b => b.key === 'winamax_fr');
    return { winamax: w ? w.price : null, best: o.best ? o.best.price : null, bestBook: o.best ? o.best.name : null, market: o.marketAvg };
  };
  return { home: pick('home'), draw: pick('draw'), away: pick('away') };
}

module.exports = { buildMarkets, h2hSummary, matchEvents, BOOK_NAMES, MARKET_LABELS, norm, sim };
