'use strict';
/* PronoFoot — interface (version gratuite, données statiques mises à jour par GitHub Actions) */

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'Europe/Paris';
const F = (o) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, ...o });
const fmtTime = (d) => F({ hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const fmtDay = (d) => F({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d));
const fmtShort = (d) => F({ day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(d));
const fmtDT = (d) => F({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
const pct = (x, d = 0) => (x == null ? '–' : (x * 100).toFixed(d).replace('.', ',') + ' %');
const odd = (x) => (x == null ? '–' : x.toFixed(2).replace('.', ','));
const eur = (x) => (x == null ? '–' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(x));
const pts = (e) => (e == null ? '' : (e > 0 ? '+' : '') + (e * 100).toFixed(1).replace('.', ',') + ' pts');
const LIVE = ['LIVE', 'HT'];
const DONE = ['FT'];
const logo = (u, cls = 'lg') => (u ? `<img class="${cls}" src="${esc(u)}" alt="" loading="lazy">` : `<span class="${cls}"></span>`);

let prefs = { favTeams: [], favMatches: [], monthlyLimit: 0, favTeamNames: {} };
const state = { day: 'all', league: 'all', q: '', winamaxOnly: true, matchTab: 'essentiel', formN: 5 };
const LS = {
  get(k, d) { try { const v = localStorage.getItem('pf-' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pf-' + k, JSON.stringify(v)); } catch { toast('Stockage local indisponible'); } },
};
Object.assign(state, LS.get('ui', {}));
const saveUi = () => LS.set('ui', { league: state.league, winamaxOnly: state.winamaxOnly, formN: state.formN });

let timers = [];
const clearTimers = () => { timers.forEach(t => clearInterval(t)); timers = []; };
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

// Les données sont lues directement dans le dépôt GitHub (à jour dès chaque mise à jour, sans attendre la republication du site)
const RAW = location.hostname.endsWith('github.io')
  ? `https://raw.githubusercontent.com/${location.hostname.split('.')[0]}/${location.pathname.split('/')[1]}/main/docs/data/` : null;
async function getData(path) {
  const bust = '?t=' + Math.floor(Date.now() / 30000);
  for (const base of [RAW, 'data/'].filter(Boolean)) {
    try {
      const r = await fetch(base + path + bust, { cache: 'no-store' });
      if (r.ok) return await r.json();
      if (r.status === 404 && base === 'data/') throw new Error('Données indisponibles (pas encore générées)');
    } catch (e) { if (base === 'data/') throw new Error(e.message.startsWith('Données') ? e.message : 'Données indisponibles (hors ligne ?)'); }
  }
  throw new Error('Données indisponibles');
}

// ---------- Direct ESPN (scores, minute, compos) depuis le téléphone ----------
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
function espnStatus(st) {
  const t = (st && st.type) || {}, n = t.name || '';
  if (/POSTPONED/.test(n)) return 'PST';
  if (/CANCEL|ABANDON/.test(n)) return 'CANC';
  if (t.state === 'pre') return 'NS';
  if (t.state === 'in') return /HALF/.test(n) ? 'HT' : 'LIVE';
  if (t.state === 'post') return t.completed ? 'FT' : 'CANC';
  return null;
}
const scoreNum = (s) => (s == null ? null : typeof s === 'object' ? +(s.value ?? s.displayValue) : +s);
function applyLive(m, comp) {
  const st = espnStatus(comp.status); if (!st) return false;
  const h = comp.competitors.find(c => c.homeAway === 'home'), a = comp.competitors.find(c => c.homeAway === 'away');
  m.status = st; m.clock = comp.status && comp.status.displayClock || null;
  if (st !== 'NS' && h && a) m.goals = { home: scoreNum(h.score), away: scoreNum(a.score) };
  m.liveAt = Date.now();
  return true;
}
const utcDay = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
async function liveHome() {
  if (!homeData) return;
  const now = Date.now();
  const hot = homeData.matches.filter(m => m.slug && (LIVE.includes(m.status) || (m.ts < now + 15 * 60e3 && m.ts > now - 4 * 3600e3 && m.status !== 'FT')));
  const keys = [...new Set(hot.map(m => m.slug + '|' + utcDay(m.ts)))];
  let changed = false;
  await Promise.all(keys.map(async (k) => {
    const [slug, day] = k.split('|');
    try {
      const j = await (await fetch(`${ESPN}/${slug}/scoreboard?dates=${day}`)).json();
      for (const ev of j.events || []) { const m = homeData.matches.find(x => x.id === String(ev.id)); if (m && ev.competitions && applyLive(m, ev.competitions[0])) changed = true; }
    } catch { /* ESPN injoignable : on garde les données du dépôt */ }
  }));
  if (changed && currentTab() === 'home' && !location.hash.startsWith('#/match')) drawHome();
}
async function liveMatch() {
  const d = matchData; if (!d) return;
  const f = d.fixture, now = Date.now();
  if (!f.slug || f.status === 'FT' || f.ts - now > 110 * 60e3 || now - f.ts > 4 * 3600e3) return;
  try {
    const j = await (await fetch(`${ESPN}/${f.slug}/summary?event=${f.id}`)).json();
    let changed = false;
    const comp = j.header && j.header.competitions && j.header.competitions[0];
    if (comp && applyLive(f, comp)) changed = true;
    const ros = (j.rosters || []).filter(t => Array.isArray(t.roster) && t.roster.some(p => p.starter));
    if (ros.length === 2 && !(d.lineups && d.lineups.available)) {
      d.lineups = { available: true, live: true, checkedAt: Date.now(), teams: ros.map(t => ({ teamId: String(t.team.id), name: t.team.shortDisplayName || t.team.displayName, formation: t.formation,
        startXI: t.roster.filter(p => p.starter).map(p => ({ name: p.athlete.displayName, number: p.jersey, pos: p.position && p.position.abbreviation })),
        subs: t.roster.filter(p => !p.starter).map(p => ({ name: p.athlete.displayName, number: p.jersey, pos: p.position && p.position.abbreviation })) })) };
      changed = true; toast('Compos publiées !');
    }
    if (changed && matchData === d) drawMatch();
  } catch { /* ESPN injoignable */ }
}
function loadPrefs() { prefs = { ...prefs, ...LS.get('prefs', {}) }; }
function savePrefs(patch) { Object.assign(prefs, patch); LS.set('prefs', prefs); }

// ---------- Journal (stocké sur l'appareil) ----------
const getBets = () => LS.get('bets', []);
const saveBets = (b) => LS.set('bets', b);
function betPL(b) { if (b.status === 'won') return b.stake * (b.odds - 1); if (b.status === 'lost') return -b.stake; if (b.status === 'cashout') return (+b.payout || 0) - b.stake; return 0; }
const monthKey = (ts) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(new Date(ts));
function betsSummary() {
  const bets = getBets(); const cur = monthKey(Date.now()); const months = {};
  let staked = 0, pl = 0, settled = 0, won = 0;
  for (const b of bets) {
    const mk = monthKey(b.placedAt); months[mk] = months[mk] || { staked: 0, pl: 0, n: 0 };
    months[mk].staked += b.stake; months[mk].pl += betPL(b); months[mk].n++;
    staked += b.stake; pl += betPL(b);
    if (['won', 'lost'].includes(b.status)) { settled++; if (b.status === 'won') won++; }
  }
  const monthStaked = months[cur] ? months[cur].staked : 0; const limit = +prefs.monthlyLimit || 0;
  return { bets: bets.slice().sort((a, b) => b.placedAt - a.placedAt), totals: { staked, pl, roi: staked ? pl / staked : null, settled, won, winRate: settled ? won / settled : null },
    months, monthStaked, limit, alert: limit ? (monthStaked >= limit ? 'depasse' : monthStaked >= 0.8 * limit ? 'proche' : null) : null };
}

// ---------- Navigation ----------
function setHeader(title, back) {
  $('#title').textContent = title;
  $('#back').hidden = !back;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === currentTab()));
}
const currentTab = () => { const h = location.hash; if (h.startsWith('#/bets')) return 'bets'; if (h.startsWith('#/history')) return 'history'; if (h.startsWith('#/settings')) return 'settings'; return 'home'; };
$('#back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
$('#refresh').onclick = () => route(true);

async function route(force) {
  clearTimers(); timersMatch.forEach(t => clearInterval(t)); timersMatch = [];
  const h = location.hash || '#/';
  const m = h.match(/^#\/match\/([\w-]+)/);
  try {
    if (m) await renderMatch(m[1]);
    else if (h.startsWith('#/bets')) renderBets();
    else if (h.startsWith('#/history')) await renderHistory();
    else if (h.startsWith('#/settings')) await renderSettings();
    else await renderHome(force);
  } catch (e) { view.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; }
  $('#refresh').classList.remove('spin');
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });

// ---------- Accueil ----------
let homeData = null;
async function renderHome(force) {
  setHeader('Matchs', false);
  if (!homeData || force) {
    view.innerHTML = '<div class="skeleton"></div>'.repeat(5);
    $('#refresh').classList.add('spin');
    homeData = await getData('matches.json', force);
  }
  drawHome();
  liveHome(); timers.push(setInterval(() => { if (!document.hidden) liveHome(); }, 45e3));
}

function drawHome() {
  const d = homeData;
  const today = dayKey(Date.now()), tomorrow = dayKey(Date.now() + 864e5);
  const anyWx = d.matches.some(m => m.hasWinamax);
  const isFav = (m) => prefs.favTeams.includes(String(m.home.id)) || prefs.favTeams.includes(String(m.away.id));
  const days = [...new Set(d.matches.map(m => dayKey(m.date)))].filter(k => k >= today).sort().slice(0, 7);
  const q = state.q.trim().toLowerCase();
  const list = d.matches.filter(m => {
    if (state.winamaxOnly && anyWx && !m.hasWinamax && !LIVE.includes(m.status)) return false;
    if (state.league !== 'all' && m.leagueKey !== state.league) return false;
    if (q && !(m.home.name + ' ' + m.away.name).toLowerCase().includes(q)) return false;
    if (state.day === 'fav') return isFav(m) && dayKey(m.date) >= today;
    if (state.day === 'all') return dayKey(m.date) >= today || LIVE.includes(m.status);
    return dayKey(m.date) === state.day;
  });
  const dayLabel = (k) => (k === today ? "Aujourd'hui" : k === tomorrow ? 'Demain' : F({ weekday: 'short', day: 'numeric' }).format(new Date(k + 'T12:00:00Z')));
  const chip = (attr, k, l, on) => `<button class="chip ${on ? 'on' : ''}" data-${attr}="${esc(k)}">${esc(l)}</button>`;

  let h = '';
  if (d.errors && d.errors.length) h += `<details class="notice bad small"><summary>${d.errors.length} source(s) en erreur</summary>${d.errors.map(e => `<div>${esc(e)}</div>`).join('')}</details>`;
  h += `<div class="filters">
    <input class="search" type="search" placeholder="Rechercher une équipe" value="${esc(state.q)}" id="q">
    <div class="chips">${chip('day', 'all', 'Tous', state.day === 'all')}${chip('day', 'fav', '★', state.day === 'fav')}${days.map(k => chip('day', k, dayLabel(k), state.day === k)).join('')}</div>
    <div class="chips">${chip('league', 'all', 'Toutes', state.league === 'all')}${d.leagues.map(l => chip('league', l.key, l.short || l.name, state.league === l.key)).join('')}</div>
  </div>`;
  if (!list.length) h += `<div class="empty">Aucun match pour ce filtre.</div>`;

  let lastDay = '', lastLeague = '';
  for (const m of list) {
    const dk = dayKey(m.date);
    if (dk !== lastDay) { h += `<div class="day">${esc(dk === today ? "Aujourd'hui" : dk === tomorrow ? 'Demain' : fmtDay(m.date))}</div>`; lastDay = dk; lastLeague = ''; }
    if (m.leagueKey !== lastLeague) { h += `<div class="league">${esc(m.leagueName)}</div>`; lastLeague = m.leagueKey; }
    h += matchRow(m, isFav(m));
  }
  h += `<label class="toggle-line"><input type="checkbox" id="wx" ${state.winamaxOnly ? 'checked' : ''}> Seulement les matchs cotés sur Winamax</label>`;
  if (d.updatedAt) h += `<p class="foot">Mis à jour ${fmtDT(d.updatedAt)}</p>`;
  view.innerHTML = h;

  $('#q').oninput = (e) => { state.q = e.target.value; clearTimeout(drawHome._t); drawHome._t = setTimeout(() => { drawHome(); const i = $('#q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  view.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { state.day = b.dataset.day; drawHome(); });
  view.querySelectorAll('[data-league]').forEach(b => b.onclick = () => { state.league = b.dataset.league; saveUi(); drawHome(); });
  $('#wx').onchange = (e) => { state.winamaxOnly = e.target.checked; saveUi(); drawHome(); };
}

function matchRow(m, fav) {
  const live = LIVE.includes(m.status), done = DONE.includes(m.status);
  const time = live ? `<span class="live">${esc(m.status === 'HT' ? 'MI-TEMPS' : m.clock || 'EN COURS')}</span>` : done ? '<span class="muted">Terminé</span>' : m.status === 'PST' ? '<span class="muted">Reporté</span>' : fmtTime(m.date);
  const o = m.odds;
  const sc = (s) => ((live || done) && m.goals && m.goals[s] != null ? `<b class="sc">${m.goals[s]}</b>` : '');
  const cell = (x, l) => `<span class="o"><small>${l}</small>${x && x.winamax ? odd(x.winamax) : '–'}</span>`;
  const tags = [];
  if (m.value) tags.push('<span class="tag val">Value</span>');
  if (m.alerts) tags.push(`<span class="tag warn">⚠ ${m.alerts}</span>`);
  if (m.lineups) tags.push('<span class="tag ok">Compos</span>');
  if (fav) tags.push('<span class="tag fav">★</span>');
  return `<a class="mrow" href="#/match/${m.id}">
    <div class="mtime">${time}</div>
    <div class="mteams">
      <div class="tm">${logo(m.home.logo, 'lg-s')}<span>${esc(m.home.name)}</span>${sc('home')}</div>
      <div class="tm">${logo(m.away.logo, 'lg-s')}<span>${esc(m.away.name)}</span>${sc('away')}</div>
      ${tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}
    </div>
    ${o && !done ? `<div class="modds">${cell(o.home, '1')}${cell(o.draw, 'N')}${cell(o.away, '2')}</div>` : ''}
  </a>`;
}

// ---------- Fiche match ----------
let matchData = null;
async function renderMatch(id) {
  setHeader('Match', true);
  view.innerHTML = '<div class="skeleton" style="height:150px"></div>' + '<div class="skeleton"></div>'.repeat(3);
  $('#refresh').classList.add('spin');
  matchData = await getData(`match/${id}.json`, true);
  drawMatch();
  liveMatch(); timersMatch.push(setInterval(() => { if (!document.hidden) liveMatch(); }, 45e3));
}
let timersMatch = [];

const TABS = [['essentiel', 'Essentiel'], ['paris', 'Paris'], ['compos', 'Compos'], ['stats', 'Stats']];

function drawMatch() {
  clearTimers();
  const d = matchData, f = d.fixture;
  setHeader(f.leagueName, true);
  const live = LIVE.includes(f.status), done = DONE.includes(f.status);
  const favT = (t) => prefs.favTeams.includes(String(t.id));
  const team = (t) => `<div class="ht">${logo(t.logo, 'lg-l')}<div class="tn">${esc(t.name)}</div><button class="star ${favT(t) ? 'on' : ''}" data-team="${esc(t.id)}" data-name="${esc(t.name)}" aria-label="Équipe favorite">★</button></div>`;
  view.innerHTML = `<div class="hero">
      ${team(f.home)}
      <div class="hmid">${live || done ? `<div class="score">${f.goals.home ?? ''}–${f.goals.away ?? ''}</div><div class="${live ? 'live' : 'muted'} small">${live ? esc(f.status === 'HT' ? 'MI-TEMPS' : f.clock || 'EN COURS') : 'Terminé'}</div>` : `<div class="score">${fmtTime(f.date)}</div><div class="muted small">${esc(fmtDay(f.date))}</div>`}</div>
      ${team(f.away)}
    </div>
    <div class="seg">${TABS.map(([k, l]) => `<button class="${state.matchTab === k ? 'on' : ''}" data-tab="${k}">${l}${k === 'compos' && d.lineups && d.lineups.available ? ' ✓' : ''}</button>`).join('')}</div>
    <div id="tabc"></div>`;
  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.matchTab = b.dataset.tab; view.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b)); drawTab(); });
  view.querySelectorAll('[data-team]').forEach(b => b.onclick = () => {
    const id = b.dataset.team, on = prefs.favTeams.includes(id);
    const names = { ...(prefs.favTeamNames || {}) }; if (on) delete names[id]; else names[id] = b.dataset.name;
    savePrefs({ favTeams: on ? prefs.favTeams.filter(x => x !== id) : [...prefs.favTeams, id], favTeamNames: names });
    b.classList.toggle('on', !on); toast(on ? 'Retirée des favoris' : 'Ajoutée aux favoris');
  });
  drawTab();
}

function drawTab() {
  clearTimers();
  const c = $('#tabc'), t = state.matchTab;
  c.innerHTML = ({ essentiel: tabEssentiel, paris: tabParis, compos: tabCompos, stats: tabStats }[t] || tabEssentiel)();
  c.querySelectorAll('[data-addbet]').forEach(b => b.onclick = (e) => { e.preventDefault(); openBetSheet(JSON.parse(b.dataset.addbet)); });
  c.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { state.matchTab = b.dataset.goto; drawMatch(); });
  c.querySelectorAll('[data-formn]').forEach(b => b.onclick = () => { state.formN = +b.dataset.formn; saveUi(); drawTab(); });
  if (t === 'compos') bindCountdown();
}

const noteErr = (k) => (matchData.errors && matchData.errors[k] ? `<p class="muted small">${esc(matchData.errors[k])}</p>` : '');

// Alertes absences (compos + blessés)
function alertsBlock(compact) {
  const d = matchData, f = d.fixture, items = [];
  const nameOf = (id) => (id === f.home.id ? f.home.name : id === f.away.id ? f.away.name : '');
  if (d.lineups && d.lineups.available) {
    for (const t of d.lineups.teams) for (const p of t.missingRegulars || []) items.push({ team: t.name, text: `<b>${esc(p.name)}</b> ${p.status === 'remplaçant' ? 'est remplaçant' : "n'est pas dans le groupe"}`, sub: `titulaire lors de ${p.starts} des ${p.of} derniers matchs` });
  }
  for (const x of d.injuries || []) items.push({ team: nameOf(x.teamId), text: `<b>${esc(x.player)}</b> : ${esc(x.status)}`, sub: [x.reason, x.date ? 'signalé le ' + fmtShort(x.date) : ''].filter(Boolean).join(' · ') });
  if (!items.length) {
    if (compact) return '';
    return `<div class="card"><h3>Absences</h3><p class="muted">${d.injuries ? 'Aucune absence signalée.' : 'Blessés : indisponible.'}</p></div>`;
  }
  return `<div class="card alert"><h3>⚠ Absences à connaître</h3>${items.slice(0, compact ? 4 : 99).map(i => `<div class="al"><div>${i.text} <span class="muted small">· ${esc(i.team)}</span></div>${i.sub ? `<div class="muted small">${esc(i.sub)}</div>` : ''}</div>`).join('')}
    ${compact && items.length > 4 ? `<button class="link" data-goto="compos">Voir tout (${items.length})</button>` : ''}</div>`;
}

function tabEssentiel() {
  const d = matchData, f = d.fixture, p = d.prediction;
  const h2h = (d.markets || []).find(m => m.market === 'h2h');
  const out = (s) => h2h && h2h.outcomes.find(o => o.side === s);
  let h = alertsBlock(true);
  if (p) {
    const col = (s, l, prob) => {
      const o = out(s), wx = o && o.books.find(b => b.key === 'winamax_fr');
      const e = o && o.edge;
      return `<div class="pc ${e != null && e >= 0.05 ? 'good' : ''}"><div class="pl">${l}</div><div class="pv">${pct(prob)}</div>
        <div class="pm">${o && o.marketAvg != null ? 'marché ' + pct(o.marketAvg) : '&nbsp;'}</div>
        <div class="po">${wx ? odd(wx.price) : '–'}</div></div>`;
    };
    h += `<div class="card">
      <div class="row between"><h3>Mon modèle</h3><span class="badge ${p.reliability}">fiabilité ${p.reliability}</span></div>
      <div class="p3">${col('home', esc(f.home.name), p.home)}${col('draw', 'Nul', p.draw)}${col('away', esc(f.away.name), p.away)}</div>
      <div class="muted small center" style="margin-top:8px">Cote Winamax en bas · encadré vert = le modèle voit ≥ 5 pts de plus que le marché</div>
    </div>`;
  } else h += `<div class="card"><h3>Mon modèle</h3><p class="muted">Indisponible${d.errors && d.errors.model ? ' : ' + esc(d.errors.model) : ''}.</p></div>`;
  if (d.analysis && d.analysis.length) h += `<div class="card"><h3>En bref</h3><ul class="analysis">${d.analysis.map(l => `<li class="${l.type}">${esc(l.text)}</li>`).join('')}</ul></div>`;
  if (p) h += `<div class="card"><div class="kv"><span>Buts attendus</span><b>${p.xgHome.toFixed(1).replace('.', ',')} – ${p.xgAway.toFixed(1).replace('.', ',')}</b></div>
    <div class="kv"><span>Plus de 2,5 buts</span><b>${pct(p.over25)}</b></div><div class="kv"><span>Les deux équipes marquent</span><b>${pct(p.btts)}</b></div>
    <div class="kv"><span>Score le plus probable</span><b>${p.topScores[0].s}</b></div></div>`;
  const lu = d.lineups;
  if (!(lu && lu.available) && f.status === 'NS') h += `<div class="card row between"><span>Compos attendues vers <b>${fmtTime(f.ts - 3600e3)}</b></span><button class="link" data-goto="compos">Détails</button></div>`;
  return h;
}

function tabParis() {
  const d = matchData, f = d.fixture;
  if (!d.markets || !d.markets.length) return `<div class="card"><p>Cotes indisponibles pour ce match.</p>${noteErr('odds')}</div>`;
  let h = d.oddsMeta && d.oddsMeta.cachedAt ? `<p class="foot">Cotes relevées ${fmtDT(d.oddsMeta.cachedAt)}</p>` : '';
  for (const m of d.markets) {
    h += `<div class="card"><h3>${esc(m.label)}${m.desc ? ' · ' + esc(m.desc) : ''}${m.line != null && !/spreads/.test(m.market) ? ' ' + String(m.line).replace('.', ',') : ''}</h3>`;
    for (const o of m.outcomes) {
      const wx = o.books.find(b => b.key === 'winamax_fr');
      const bet = { fixtureId: f.id, matchDate: f.date, match: `${f.home.name} – ${f.away.name}`, market: m.label, selection: o.label, odds: wx ? wx.price : o.best && o.best.price, bookmaker: wx ? 'Winamax' : o.best && o.best.name, modelProb: o.model };
      const e = o.edge;
      h += `<details class="oc"><summary>
          <span class="ol">${esc(o.label)}</span>
          <span class="om">${o.model != null ? `<b>${pct(o.model)}</b> <small class="muted">vs ${pct(o.marketAvg)}</small>` : `<small class="muted">marché ${pct(o.marketAvg)}</small>`}</span>
          <span class="ov ${e != null && e >= 0.05 ? 'good' : ''}">${wx ? odd(wx.price) : odd(o.best && o.best.price)}</span>
        </summary>
        <div class="od">
          <div class="kv"><span>Mon modèle</span><b>${o.model == null ? 'indisponible' : pct(o.model, 1)}</b></div>
          <div class="kv"><span>Marché (sans marge)</span><b>${o.marketAvg == null ? 'indisponible' : pct(o.marketAvg, 1)}</b></div>
          ${e != null ? `<div class="kv"><span>Écart</span><b class="${e > 0.02 ? 'pos' : e < -0.02 ? 'neg' : ''}">${pts(e)}</b></div>` : ''}
          ${o.best ? `<div class="kv"><span>Meilleure cote</span><b>${odd(o.best.price)} · ${esc(o.best.name)}</b></div>` : ''}
          <div class="books">${o.books.map(b => `<span>${esc(b.name)} <b>${odd(b.price)}</b> <small class="muted">${b.fair == null ? '' : pct(b.fair)}</small></span>`).join('')}</div>
          <button class="btn small" data-addbet='${esc(JSON.stringify(bet))}'>＋ Ajouter à mon journal</button>
        </div></details>`;
    }
    h += '</div>';
  }
  h += '<p class="foot">% en gras = mon modèle · « vs » = marché (moyenne des bookmakers, marge retirée) · cote = Winamax. Touche une ligne pour le détail.</p>';
  return h;
}

function tabCompos() {
  const d = matchData, f = d.fixture, lu = d.lineups;
  let h = alertsBlock(false);
  if (!lu || !lu.available) {
    h += `<div class="card center"><h3>Compositions</h3>
      <p>${lu && lu.error ? esc(lu.error) : 'Pas encore publiées.'}</p>
      <div class="countdown" id="cd">–</div>
      <p class="muted small">Estimation : vers ${fmtTime(f.ts - 3600e3)} (≈ 1 h avant le match). Vérification automatique toutes les 15 min.</p></div>`;
    return h;
  }
  for (const t of lu.teams) {
    const missing = new Set((t.missingRegulars || []).map(p => p.name));
    h += `<div class="card"><div class="row between"><h3>${esc(t.name)}</h3><span class="badge">${esc(t.formation || '')}</span></div>
      <div class="xi">${t.startXI.map(p => `<div><span class="n">${esc(p.number ?? '')}</span>${esc(p.name)}<span class="pos-tag">${esc(p.pos || '')}</span></div>`).join('')}</div>
      <details><summary>Remplaçants (${t.subs.length})</summary><div class="xi">${t.subs.map(p => `<div class="${missing.has(p.name) ? 'neg' : ''}"><span class="n">${esc(p.number ?? '')}</span>${esc(p.name)}${missing.has(p.name) ? ' <small>(habituel titulaire)</small>' : ''}</div>`).join('')}</div></details></div>`;
  }
  h += `<p class="foot">Source : ESPN (non officielle)${lu.checkedAt ? ' · vérifié ' + fmtDT(lu.checkedAt) : ''}</p>`;
  return h;
}

function bindCountdown() {
  const cd = $('#cd'); if (!cd) return;
  const at = matchData.fixture.ts - 3600e3;
  const tick = () => {
    const ms = at - Date.now();
    if (ms <= 0) { cd.textContent = 'Imminent'; return; }
    const hh = Math.floor(ms / 3600e3), mm = Math.floor(ms % 3600e3 / 60e3), ss = Math.floor(ms % 60e3 / 1e3);
    cd.textContent = hh >= 24 ? `${Math.floor(hh / 24)} j ${hh % 24} h` : `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  };
  tick(); timers.push(setInterval(tick, 1000));
}

function formCard(team, s, row) {
  if (!s || !s.n) return `<div class="card"><h3>${esc(team.name)}</h3><p class="muted">Forme indisponible.</p></div>`;
  const r1 = (x) => (s.n ? (x / s.n).toFixed(1).replace('.', ',') : '–');
  return `<div class="card"><div class="row between"><h3>${esc(team.name)}</h3><div class="form">${s.list.slice(0, 5).map(m => `<i class="${m.res}">${m.res}</i>`).join('')}</div></div>
    <div class="kv"><span>Bilan (${s.n} m.)</span><b>${s.V}V ${s.N}N ${s.D}D</b></div>
    <div class="kv"><span>Buts / match</span><b>${r1(s.gf)} marqués · ${r1(s.ga)} encaissés</b></div>
    <div class="kv"><span>Plus de 2,5 buts</span><b>${s.over25}/${s.n}</b></div>
    <div class="kv"><span>Les deux marquent</span><b>${s.btts}/${s.n}</b></div>
    ${row && row.home && row.away ? `<div class="kv"><span>Saison dom. / ext.</span><b>${row.home.win}-${row.home.draw}-${row.home.lose} / ${row.away.win}-${row.away.draw}-${row.away.lose}</b></div>` : ''}
    <details><summary>Derniers matchs</summary><div class="list-m">${s.list.map(m => `<div class="r"><span class="muted small">${fmtShort(m.date)}</span><span class="grow">${m.home ? 'vs' : '@'} ${esc(m.opp.name)}</span><span>${m.gf}-${m.ga}</span><span class="form"><i class="${m.res}">${m.res}</i></span></div>`).join('')}</div></details></div>`;
}

function tabStats() {
  const d = matchData, f = d.fixture, n = state.formN;
  let h = `<div class="chips">${[5, 10].map(k => `<button class="chip ${n === k ? 'on' : ''}" data-formn="${k}">${k} derniers</button>`).join('')}</div>`;
  h += formCard(f.home, d.form && d.form['home' + n], d.rows && d.rows.home) + formCard(f.away, d.form && d.form['away' + n], d.rows && d.rows.away);
  // Face-à-face
  if (d.h2h && d.h2h.length) {
    let w = 0, dr = 0, l = 0;
    for (const m of d.h2h) { const hg = m.home.id === f.home.id ? m.goals.home : m.goals.away, ag = m.home.id === f.home.id ? m.goals.away : m.goals.home; if (hg > ag) w++; else if (hg === ag) dr++; else l++; }
    h += `<div class="card"><h3>Face-à-face</h3><div class="kv"><span>${esc(f.home.name)} / nuls / ${esc(f.away.name)}</span><b>${w} / ${dr} / ${l}</b></div>
      <details><summary>${d.h2h.length} derniers matchs</summary><div class="list-m">${d.h2h.map(m => `<div class="r"><span class="muted small">${fmtShort(m.date)}</span><span class="grow">${esc(m.home.name)} – ${esc(m.away.name)}</span><b>${m.goals.home}-${m.goals.away}</b></div>`).join('')}</div></details></div>`;
  } else h += `<div class="card"><h3>Face-à-face</h3><p class="muted">${d.h2h ? 'Aucun récent.' : 'Indisponible.'}</p></div>`;
  // Classement
  if (d.standings && d.standings.length) {
    const ids = [f.home.id, f.away.id];
    const near = d.standings.filter(r => ids.includes(r.team.id));
    h += `<div class="card"><h3>Classement</h3>${near.map(r => `<div class="kv"><span>${r.rank}. ${esc(r.team.name)}</span><b>${r.points} pts · ${r.all.played} j · ${r.goalsDiff > 0 ? '+' : ''}${r.goalsDiff}</b></div>`).join('')}
      <details><summary>Classement complet</summary><div class="tscroll"><table><tr><th>#</th><th class="l">Équipe</th><th>J</th><th>Pts</th><th>Diff</th></tr>
      ${d.standings.map(r => `<tr class="${ids.includes(r.team.id) ? 'hl' : ''}"><td>${r.rank}</td><td class="l">${esc(r.team.name)}</td><td>${r.all.played}</td><td><b>${r.points}</b></td><td>${r.goalsDiff > 0 ? '+' : ''}${r.goalsDiff}</td></tr>`).join('')}</table></div></details></div>`;
  }
  return h;
}

// ---------- Ajout d'un pari ----------
function openBetSheet(pre = {}) {
  const s = $('#sheet');
  s.innerHTML = `<div class="panel"><div class="row between"><h3 style="margin:0">Ajouter un pari</h3><button class="icon-btn" id="closeS">✕</button></div>
    <form id="betForm">
      <label class="f">Sélection *</label><input name="selection" required value="${esc(pre.selection || '')}">
      <div class="row"><div class="grow"><label class="f">Cote *</label><input name="odds" inputmode="decimal" required value="${pre.odds ? String(pre.odds).replace('.', ',') : ''}"></div>
      <div class="grow"><label class="f">Mise (€) *</label><input name="stake" inputmode="decimal" required autofocus></div></div>
      <details><summary>Plus d'options</summary>
        <label class="f">Match</label><input name="match" value="${esc(pre.match || '')}">
        <label class="f">Marché</label><input name="market" value="${esc(pre.market || '')}">
        <label class="f">Bookmaker</label><select name="bookmaker">${['Winamax', 'Unibet', 'Betclic', 'PMU', 'NetBet', 'Autre'].map(b => `<option ${b === pre.bookmaker ? 'selected' : ''}>${b}</option>`).join('')}</select>
        <label class="f">Note</label><input name="note"></details>
      <p id="limitWarn" class="small"></p>
      <button class="btn primary block" type="submit">Enregistrer</button></form></div>`;
  s.hidden = false;
  const close = () => { s.hidden = true; s.innerHTML = ''; };
  $('#closeS').onclick = close; s.onclick = (e) => { if (e.target === s) close(); };
  const form = $('#betForm');
  const warn = () => {
    const sum = betsSummary(); const stake = parseFloat(String(form.stake.value).replace(',', '.')) || 0;
    if (!sum.limit) return; const after = sum.monthStaked + stake;
    $('#limitWarn').innerHTML = after > sum.limit ? `<span class="neg">⚠ Dépasse ta limite du mois (${eur(after)} / ${eur(sum.limit)})</span>` : `<span class="muted">Ce mois-ci : ${eur(after)} / ${eur(sum.limit)}</span>`;
  };
  form.stake.oninput = warn; warn();
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const oddsV = parseFloat(fd.odds.replace(',', '.')), stake = parseFloat(fd.stake.replace(',', '.'));
    if (!(oddsV > 1) || !(stake > 0) || !fd.selection) return toast('Mise, cote (>1) et sélection obligatoires');
    saveBets([...getBets(), { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), placedAt: Date.now(), fixtureId: pre.fixtureId || null, matchDate: pre.matchDate || null,
      match: fd.match || '', market: fd.market || '', selection: fd.selection, odds: oddsV, stake, bookmaker: fd.bookmaker || '', status: 'pending', payout: null, note: fd.note || '', modelProb: pre.modelProb ?? null }]);
    const r = betsSummary(); close();
    toast(r.alert === 'depasse' ? '⚠ Enregistré — limite mensuelle dépassée !' : r.alert === 'proche' ? 'Enregistré — plus de 80 % de ta limite' : 'Pari enregistré', 3500);
    if (currentTab() === 'bets') renderBets();
  };
}

// ---------- Mes paris ----------
const ST = { pending: 'En cours', won: 'Gagné', lost: 'Perdu', void: 'Remboursé', cashout: 'Cash-out' };
function renderBets() {
  setHeader('Mes paris', false);
  const s = betsSummary(), t = s.totals;
  let h = '';
  if (s.alert === 'depasse') h += `<div class="notice bad">⚠ Limite du mois dépassée : ${eur(s.monthStaked)} / ${eur(s.limit)}</div>`;
  else if (s.alert === 'proche') h += `<div class="notice">${Math.round(s.monthStaked / s.limit * 100)} % de ta limite du mois engagés</div>`;
  h += `<div class="card">
    <div class="big ${t.pl > 0 ? 'pos' : t.pl < 0 ? 'neg' : ''}">${t.pl > 0 ? '+' : ''}${eur(t.pl)}</div>
    <div class="muted center small">gains / pertes · ROI ${t.roi == null ? '–' : pct(t.roi, 1)} · réussite ${t.winRate == null ? '–' : pct(t.winRate)}</div>
    ${s.limit ? `<div class="kv" style="margin-top:12px"><span>Misé ce mois</span><b>${eur(s.monthStaked)} / ${eur(s.limit)}</b></div><div class="progress"><i style="width:${Math.min(100, s.monthStaked / s.limit * 100)}%;background:${s.alert === 'depasse' ? 'var(--bad)' : s.alert ? 'var(--warn)' : 'var(--accent)'}"></i></div>` : `<div class="kv" style="margin-top:12px"><span>Misé ce mois</span><b>${eur(s.monthStaked)}</b></div>`}
  </div>
  <button class="btn primary block" id="addBet">＋ Ajouter un pari</button>`;
  if (!s.bets.length) h += '<div class="empty">Aucun pari. Ajoute-les depuis l\'onglet « Paris » d\'un match.</div>';
  for (const b of s.bets) {
    const pl = b.status === 'pending' ? null : betPL(b);
    h += `<details class="bet"><summary><div class="grow"><div><b>${esc(b.selection)}</b> <span class="muted">@ ${odd(b.odds)}</span></div><div class="muted small">${esc(b.match)} · ${eur(b.stake)}</div></div>
      <div class="st-${b.status} right">${pl != null ? `<b>${pl > 0 ? '+' : ''}${eur(pl)}</b><br>` : ''}<small>${ST[b.status]}</small></div></summary>
      <div class="st">${['won', 'lost', 'void', 'cashout', 'pending'].filter(k => k !== b.status).map(k => `<button class="btn small" data-bid="${b.id}" data-st="${k}">${ST[k]}</button>`).join('')}<button class="btn small danger" data-del="${b.id}">Supprimer</button></div>
      <div class="muted small">${esc(b.market)}${b.bookmaker ? ' · ' + esc(b.bookmaker) : ''} · ${fmtDT(b.placedAt)}${b.modelProb != null ? ' · modèle ' + pct(b.modelProb) : ''}</div></details>`;
  }
  const months = Object.entries(s.months).sort((a, b) => b[0].localeCompare(a[0]));
  if (months.length) h += `<details class="card"><summary><b>Bilan par mois</b></summary><table><tr><th class="l">Mois</th><th>Paris</th><th>Misé</th><th>Résultat</th></tr>${months.map(([k, v]) => `<tr><td class="l">${k}</td><td>${v.n}</td><td>${eur(v.staked)}</td><td class="${v.pl > 0 ? 'pos' : v.pl < 0 ? 'neg' : ''}">${v.pl > 0 ? '+' : ''}${eur(v.pl)}</td></tr>`).join('')}</table></details>`;
  view.innerHTML = h;
  $('#addBet').onclick = () => openBetSheet();
  view.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
    const body = { status: b.dataset.st };
    if (b.dataset.st === 'cashout') { const v = prompt('Montant récupéré (€) ?'); if (v == null) return; body.payout = parseFloat(v.replace(',', '.')) || 0; }
    saveBets(getBets().map(x => (x.id === b.dataset.bid ? { ...x, ...body } : x))); renderBets();
  });
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { if (confirm('Supprimer ce pari ?')) { saveBets(getBets().filter(x => x.id !== b.dataset.del)); renderBets(); } });
}

// ---------- Historique du modèle ----------
function predictionStats(all) {
  const done = Object.values(all).filter(p => p.result && !p.result.void && p.result.home != null);
  const argmax = (o) => ['home', 'draw', 'away'].reduce((a, k) => ((o[k] ?? -1) > (o[a] ?? -1) ? k : a), 'home');
  const outcome = (r) => (r.home > r.away ? 'home' : r.home === r.away ? 'draw' : 'away');
  const s = { n: done.length, hit: 0, brier: 0, over25: 0, btts: 0, mn: 0, mhit: 0, byRel: {} };
  for (const p of done) {
    const o = outcome(p.result), ok = argmax(p.model) === o;
    if (ok) s.hit++;
    s.brier += ['home', 'draw', 'away'].reduce((a, k) => a + ((p.model[k] || 0) - (k === o ? 1 : 0)) ** 2, 0);
    if ((p.model.over25 >= 0.5) === (p.result.home + p.result.away > 2.5)) s.over25++;
    if ((p.model.btts >= 0.5) === (p.result.home > 0 && p.result.away > 0)) s.btts++;
    const rel = p.reliability || '?'; s.byRel[rel] = s.byRel[rel] || { n: 0, hit: 0 }; s.byRel[rel].n++; if (ok) s.byRel[rel].hit++;
    if (p.market && p.market.home && p.market.home.avg != null) {
      s.mn++; if (argmax({ home: p.market.home.avg, draw: p.market.draw && p.market.draw.avg, away: p.market.away && p.market.away.avg }) === o) s.mhit++;
    }
  }
  if (s.n) s.brier /= s.n;
  return s;
}

async function renderHistory() {
  setHeader('Mon modèle', false);
  view.innerHTML = '<div class="skeleton"></div>'.repeat(3);
  const all = await getData('predictions.json', true);
  const s = predictionStats(all);
  const list = Object.values(all).sort((a, b) => b.ts - a.ts).filter(p => p.result).slice(0, 200);
  let h = `<div class="card">
    <div class="big">${s.n ? pct(s.hit / s.n) : '–'}</div>
    <div class="muted center small">de bons pronostics 1N2 sur ${s.n} match(s) joué(s)</div>
    <div class="kv" style="margin-top:12px"><span>Favori du marché (pour comparer)</span><b>${s.mn ? pct(s.mhit / s.mn) : '–'}</b></div>
    <div class="kv"><span>Plus/moins 2,5 buts</span><b>${s.n ? pct(s.over25 / s.n) : '–'}</b></div>
    <div class="kv"><span>Les deux équipes marquent</span><b>${s.n ? pct(s.btts / s.n) : '–'}</b></div>
    ${Object.entries(s.byRel).map(([k, v]) => `<div class="kv"><span>Fiabilité ${esc(k)}</span><b>${pct(v.hit / v.n)} (${v.hit}/${v.n})</b></div>`).join('')}
  </div><p class="foot">Prédictions figées au coup d'envoi. Il faut 50 à 100 matchs avant de conclure.</p>`;
  const lab = { home: '1', draw: 'N', away: '2' };
  for (const p of list) {
    const pick = ['home', 'draw', 'away'].reduce((a, k) => (p.model[k] > p.model[a] ? k : a), 'home');
    let res = '<span class="muted">annulé</span>';
    if (!p.result.void) { const o = p.result.home > p.result.away ? 'home' : p.result.home === p.result.away ? 'draw' : 'away'; res = `${p.result.home}-${p.result.away} ${o === pick ? '<span class="pos">✓</span>' : '<span class="neg">✗</span>'}`; }
    h += `<div class="hrow"><div class="grow"><div>${esc(p.home)} – ${esc(p.away)}</div><div class="muted small">${fmtShort(p.ts)} · prono ${lab[pick]} (${pct(p.model[pick])})</div></div><b>${res}</b></div>`;
  }
  if (!list.length) h += '<div class="empty">Pas encore de match terminé à évaluer.</div>';
  view.innerHTML = h;
}

// ---------- Réglages ----------
async function renderSettings() {
  setHeader('Réglages', false);
  let d = null; try { d = await getData('matches.json', true); } catch {}
  const q = (d && d.quota) || {};
  view.innerHTML = `
    <div class="card"><h3>Limite de mise mensuelle</h3>
      <div class="row"><input id="limit" inputmode="decimal" placeholder="ex. 100 €" value="${prefs.monthlyLimit || ''}"><button class="btn primary" id="saveLimit">OK</button></div>
      <p class="muted small">Alerte à 80 % et au dépassement.</p></div>
    <div class="card"><h3>Données</h3>
      <div class="kv"><span>Dernière mise à jour</span><b>${d && d.updatedAt ? fmtDT(d.updatedAt) : 'indisponible'}</b></div>
      <div class="kv"><span>Crédits de cotes restants</span><b>${q.oddsRemaining != null ? q.oddsRemaining + ' / 500' : 'indisponible'}</b></div>
      ${d && d.errors && d.errors.length ? d.errors.map(e => `<div class="notice bad small">${esc(e)}</div>`).join('') : ''}
      <p class="muted small">Matchs, stats, compos et blessés : ESPN (source non officielle). Cotes : The Odds API.</p></div>
    <div class="card"><h3>Sauvegarde</h3>
      <p class="muted small">Ton journal est stocké sur cet appareil uniquement.</p>
      <div class="row"><button class="btn grow" id="exp">Exporter</button><label class="btn grow center">Importer<input type="file" id="imp" accept="application/json" hidden></label></div></div>
    <p class="foot">Jeu responsable : Joueurs Info Service 09 74 75 13 13. Interdit aux mineurs.</p>`;
  $('#saveLimit').onclick = () => { savePrefs({ monthlyLimit: parseFloat($('#limit').value.replace(',', '.')) || 0 }); toast('Limite enregistrée'); };
  $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify({ bets: getBets(), prefs }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `pronofoot-sauvegarde-${dayKey(Date.now())}.json`; a.click();
  };
  $('#imp').onchange = async (e) => {
    try {
      const j = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(j.bets)) throw new Error('Fichier invalide');
      if (!confirm(`Remplacer le journal actuel par ${j.bets.length} pari(s) ?`)) return;
      saveBets(j.bets); if (j.prefs) savePrefs(j.prefs);
      toast('Sauvegarde importée'); renderSettings();
    } catch (err) { toast(err.message); }
  };
}

// ---------- Démarrage ----------
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
loadPrefs(); route();
