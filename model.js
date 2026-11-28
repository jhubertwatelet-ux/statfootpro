'use strict';
// Modèle de Poisson : force d'attaque/défense (saison, domicile/extérieur) + forme récente.
// Aucune valeur par défaut inventée : si les données manquent, le modèle renvoie null.

const MAXG = 10;

function poisson(k, l) {
  let p = Math.exp(-l);
  for (let i = 1; i <= k; i++) p *= l / i;
  return p;
}

// Rétrécissement vers une valeur a priori selon la taille d'échantillon n
const shrink = (x, n, prior, k) => (n * x + k * prior) / (n + k);

/**
 * @param {object} p
 *  p.table : lignes du classement API-Football (all/home/away)
 *  p.homeId, p.awayId
 *  p.homeForm, p.awayForm : { n, gf, ga } sur les derniers matchs (toutes compétitions)
 */
function computeLambdas(p) {
  const t = p.table || [];
  const H = t.find(r => r.team.id === p.homeId);
  const A = t.find(r => r.team.id === p.awayId);
  if (!H || !A) return { error: 'Équipe absente du classement' };

  let hg = 0, hp = 0, ag = 0, ap = 0;
  for (const r of t) { hg += r.home.goals.for; hp += r.home.played; ag += r.away.goals.for; ap += r.away.played; }
  if (hp < 5 || ap < 5 || hg === 0 || ag === 0) return { error: 'Pas assez de matchs joués dans la saison' };
  const avgHome = hg / hp, avgAway = ag / ap, avgAll = (hg + ag) / (hp + ap);

  const rate = (g, n) => (n > 0 ? g / n : null);
  // Forces globales (tous matchs de la saison), rétrécies vers 1
  const ovr = (row) => {
    const n = row.all.played;
    return {
      att: shrink(n ? rate(row.all.goals.for, n) / avgAll : 1, n, 1, 3),
      def: shrink(n ? rate(row.all.goals.against, n) / avgAll : 1, n, 1, 3),
      n,
    };
  };
  const oH = ovr(H), oA = ovr(A);

  // Forces spécifiques au lieu, rétrécies vers les forces globales
  const nHh = H.home.played, nAa = A.away.played;
  let attH = shrink(nHh ? rate(H.home.goals.for, nHh) / avgHome : oH.att, nHh, oH.att, 3);
  let defH = shrink(nHh ? rate(H.home.goals.against, nHh) / avgAway : oH.def, nHh, oH.def, 3);
  let attA = shrink(nAa ? rate(A.away.goals.for, nAa) / avgAway : oA.att, nAa, oA.att, 3);
  let defA = shrink(nAa ? rate(A.away.goals.against, nAa) / avgHome : oA.def, nAa, oA.def, 3);

  // Forme récente (30 %) si disponible
  const W = 0.3;
  const formUsed = { home: false, away: false };
  if (p.homeForm && p.homeForm.n >= 3) {
    attH = (1 - W) * attH + W * (p.homeForm.gf / p.homeForm.n / avgAll);
    defH = (1 - W) * defH + W * (p.homeForm.ga / p.homeForm.n / avgAll);
    formUsed.home = true;
  }
  if (p.awayForm && p.awayForm.n >= 3) {
    attA = (1 - W) * attA + W * (p.awayForm.gf / p.awayForm.n / avgAll);
    defA = (1 - W) * defA + W * (p.awayForm.ga / p.awayForm.n / avgAll);
    formUsed.away = true;
  }

  const clamp = (x) => Math.min(4.5, Math.max(0.15, x));
  const lh = clamp(avgHome * attH * defA);
  const la = clamp(avgAway * attA * defH);

  // Indice de fiabilité
  const minPlayed = Math.min(oH.n, oA.n);
  const minVenue = Math.min(nHh, nAa);
  let reliability = 'fort';
  const reasons = [];
  if (minPlayed < 6 || minVenue < 3) { reliability = 'faible'; reasons.push(`peu de matchs joués cette saison (${minPlayed})`); }
  else if (minPlayed < 12 || minVenue < 6) { reliability = 'moyen'; reasons.push(`${minPlayed} matchs de saison minimum par équipe`); }
  else reasons.push(`${minPlayed}+ matchs de saison par équipe`);
  if (!formUsed.home || !formUsed.away) {
    if (reliability === 'fort') reliability = 'moyen';
    reasons.push('forme récente incomplète');
  }

  return { lh, la, avgHome, avgAway, reliability, reliabilityReason: reasons.join(', '), formUsed };
}

function scoreMatrix(lh, la) {
  const m = [];
  for (let i = 0; i <= MAXG; i++) { m[i] = []; for (let j = 0; j <= MAXG; j++) m[i][j] = poisson(i, lh) * poisson(j, la); }
  return m;
}

function sumWhere(m, f) {
  let s = 0;
  for (let i = 0; i <= MAXG; i++) for (let j = 0; j <= MAXG; j++) if (f(i, j)) s += m[i][j];
  return s;
}

function summary(m, lh, la) {
  const ph = sumWhere(m, (i, j) => i > j), pd = sumWhere(m, (i, j) => i === j), pa = sumWhere(m, (i, j) => i < j);
  const scores = [];
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) scores.push({ s: `${i}-${j}`, p: m[i][j] });
  scores.sort((a, b) => b.p - a.p);
  return {
    xgHome: lh, xgAway: la,
    home: ph, draw: pd, away: pa,
    over25: sumWhere(m, (i, j) => i + j > 2.5),
    btts: sumWhere(m, (i, j) => i > 0 && j > 0),
    topScores: scores.slice(0, 5),
  };
}

/**
 * Probabilité du modèle pour une issue d'un marché The Odds API.
 * side : 'home' | 'away' | 'draw' | 'over' | 'under' | 'yes' | 'no' | combos ; point éventuel.
 * Renvoie null si le modèle ne couvre pas cette issue.
 */
function outcomeProb(m, market, o) {
  const { side, point, team } = o;
  const P = (f) => sumWhere(m, f);
  // Pari « gagné / perdu / remboursé » : on renvoie P(gagné | non remboursé)
  const ah = (f) => {
    const win = P((i, j) => f(i, j) > 0), lose = P((i, j) => f(i, j) < 0);
    return win + lose > 0 ? win / (win + lose) : null;
  };
  const isQuarter = (x) => x != null && Math.abs((x * 4) % 2) === 1;
  switch (market) {
    case 'h2h': case 'h2h_3_way':
      if (side === 'home') return P((i, j) => i > j);
      if (side === 'draw') return P((i, j) => i === j);
      if (side === 'away') return P((i, j) => i < j);
      return null;
    case 'draw_no_bet':
      if (side === 'home') return ah((i, j) => i - j);
      if (side === 'away') return ah((i, j) => j - i);
      return null;
    case 'double_chance':
      if (side === 'home_draw') return P((i, j) => i >= j);
      if (side === 'draw_away') return P((i, j) => i <= j);
      if (side === 'home_away') return P((i, j) => i !== j);
      return null;
    case 'btts':
      if (side === 'yes') return P((i, j) => i > 0 && j > 0);
      if (side === 'no') return P((i, j) => !(i > 0 && j > 0));
      return null;
    case 'totals': case 'alternate_totals':
      if (point == null || isQuarter(point)) return null;
      if (side === 'over') return ah((i, j) => i + j - point);
      if (side === 'under') return ah((i, j) => point - (i + j));
      return null;
    case 'team_totals': case 'alternate_team_totals':
      if (point == null || isQuarter(point) || !team) return null;
      { const g = (i, j) => (team === 'home' ? i : j);
        if (side === 'over') return ah((i, j) => g(i, j) - point);
        if (side === 'under') return ah((i, j) => point - g(i, j)); }
      return null;
    case 'spreads': case 'alternate_spreads':
      if (point == null || isQuarter(point)) return null;
      if (side === 'home') return ah((i, j) => i + point - j);
      if (side === 'away') return ah((i, j) => j + point - i);
      return null;
    default:
      return null;
  }
}

module.exports = { computeLambdas, scoreMatrix, summary, outcomeProb };
