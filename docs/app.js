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
  if (t.state === 'in') return /HALFTIME|HALF_TIME/.test(n) ? 'HT' : 'LIVE';
  if (t.state === 'post') return t.completed ? 'FT' : 'CANC';
  return null;
}
const scoreNum = (s) => (s == null ? null : typeof s === 'object' ? +(s.value ?? s.displayValue) : +s);
function applyLive(m, comp) {
  const st = espnStatus(comp.status); if (!st) return false;
  const h = comp.competitors.find(c => c.homeAway === 'home'), a = comp.competitors.find(c => c.homeAway === 'away');
  m.status = st; m.clock = comp.status && comp.status.displayClock || null;
  if (st !== 'NS' && h && a) {
    const g = { home: scoreNum(h.score), away: scoreNum(a.score) };
    if (m.goals && m.goals.home != null && (g.home !== m.goals.home || g.away !== m.goals.away)) m.flashUntil = Date.now() + 6000;
    m.goals = g;
  }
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
  if (!f.slug || (f.status === 'FT' && f.stats) || f.ts - now > 110 * 60e3 || now - f.ts > 4 * 3600e3) return;
  try {
    const j = await (await fetch(`${ESPN}/${f.slug}/summary?event=${f.id}`)).json();
    let changed = false;
    const comp = j.header && j.header.competitions && j.header.competitions[0];
    if (comp && applyLive(f, comp)) changed = true;
    const evs = (j.keyEvents || []).filter(e => e.scoringPlay || /red card|goal|penalty/i.test((e.type && e.type.text) || '')).map(e => ({
      min: e.clock && e.clock.displayValue || '', team: e.team && String(e.team.id),
      who: (e.participants && e.participants[0] && e.participants[0].athlete && e.participants[0].athlete.displayName) || '',
      red: /red card/i.test((e.type && e.type.text) || ''), og: /own goal/i.test((e.type && e.type.text) || ''), pen: /penalty/i.test((e.type && e.type.text) || ''),
      ast: (e.participants && e.participants[1] && e.participants[1].athlete && e.participants[1].athlete.displayName) || '' }))
      .filter(e => e.red || !/miss|saved/i.test(e.who));
    if (JSON.stringify(evs) !== JSON.stringify(f.events || [])) { f.events = evs; changed = true; }
    const stt = statsFrom(j, f.home.id, f.away.id);
    if (Object.keys(stt.home).length && JSON.stringify(stt) !== JSON.stringify(f.stats || null)) { f.stats = stt; changed = true; }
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
  const pm = h.match(/^#\/past\/([\w-]+)(?:\?s=([\w.,-]*))?/);
  try {
    if (pm) await renderPast(pm[1], (pm[2] || '').split(',').filter(Boolean));
    else if (m) await renderMatch(m[1]);
    else if (h.startsWith('#/bets')) renderBets();
    else if (h.startsWith('#/history')) await renderHistory();
    else if (h.startsWith('#/settings')) await renderSettings();
    else await renderHome(force);
  } catch (e) { view.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; }
  $('#refresh').classList.remove('spin');
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (location.hash.startsWith('#/match')) liveMatch(); else liveHome(); } });
const agoText = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 5 ? 'à l\'instant' : s < 60 ? `il y a ${s} s` : `il y a ${Math.round(s / 60)} min`; };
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
  drawHome(true);
  liveHome();
  let tick = 0; // toutes les 15 s s'il y a un match en cours, sinon toutes les 60 s
  timers.push(setInterval(() => { tick++; const anyLive = homeData && homeData.matches.some(m => LIVE.includes(m.status));
    if (!document.hidden && (anyLive || tick % 4 === 0)) liveHome(); }, 15e3));
}

function drawHome(animate) {
  const d = homeData;
  const today = dayKey(Date.now()), tomorrow = dayKey(Date.now() + 864e5);
  const anyWx = d.matches.some(m => m.hasWinamax);
  const isFav = (m) => prefs.favTeams.includes(String(m.home.id)) || prefs.favTeams.includes(String(m.away.id));
  const days = [...new Set(d.matches.map(m => dayKey(m.date)))].filter(k => k >= today).sort().slice(0, 7);
  const q = state.q.trim().toLowerCase();
  const list = d.matches.filter(m => {
    // On ne cache que les matchs dont les cotes ont été relevées et qui ne sont pas chez Winamax
    if (state.winamaxOnly && anyWx && m.oddsChecked && !m.hasWinamax && !LIVE.includes(m.status)) return false;
    if (state.league !== 'all' && m.leagueKey !== state.league) return false;
    if (q && !(m.home.name + ' ' + m.away.name).toLowerCase().includes(q)) return false;
    if (state.day === 'fav') return isFav(m) && dayKey(m.date) >= today;
    if (state.day === 'pick') return !!m.pick && dayKey(m.date) >= today;
    if (state.day === 'all') return dayKey(m.date) >= today || LIVE.includes(m.status);
    return dayKey(m.date) === state.day;
  });
  const dayLabel = (k) => (k === today ? "Aujourd'hui" : k === tomorrow ? 'Demain' : F({ weekday: 'short', day: 'numeric' }).format(new Date(k + 'T12:00:00Z')));
  const chip = (attr, k, l, on, cls = '') => `<button class="chip ${cls} ${on ? 'on' : ''}" data-${attr}="${esc(k)}">${esc(l)}</button>`;
  const emo = Object.fromEntries(d.leagues.map(l => [l.key, l.emoji || '⚽']));
  const upcoming = d.matches.filter(m => dayKey(m.date) >= today || LIVE.includes(m.status));
  const count = (k) => upcoming.filter(m => m.leagueKey === k && (!state.winamaxOnly || !anyWx || !m.oddsChecked || m.hasWinamax)).length;
  const nPicks = upcoming.filter(m => m.pick).length;

  let h = '';
  if (d.errors && d.errors.length) h += `<details class="notice bad small"><summary>${d.errors.length} source(s) en erreur</summary>${d.errors.map(e => `<div>${esc(e)}</div>`).join('')}</details>`;
  h += `<div class="filters">
    <input class="search" type="search" placeholder="Rechercher une équipe" value="${esc(state.q)}" id="q">
    <div class="chips wrap">${chip('day', 'all', '📅 Tous', state.day === 'all')}${chip('day', 'pick', `🔥 À prendre${nPicks ? ' (' + nPicks + ')' : ''}`, state.day === 'pick', 'hot')}${chip('day', 'fav', '★ Favoris', state.day === 'fav')}${days.map(k => chip('day', k, dayLabel(k), state.day === k)).join('')}</div>
    <div class="lgrid">${chip('league', 'all', '🌍 Toutes', state.league === 'all')}${d.leagues.filter(l => count(l.key) || state.league === l.key).map(l => chip('league', l.key, `${l.emoji || '⚽'} ${l.short || l.name}`, state.league === l.key)).join('')}</div>
  </div>`;
  if (!list.length) h += `<div class="empty">Aucun match pour ce filtre.</div>`;

  let lastDay = '', lastLeague = '', nRow = 0;
  for (const m of list) {
    const dk = dayKey(m.date);
    if (dk !== lastDay) { h += `<div class="day">${esc(dk === today ? "Aujourd'hui" : dk === tomorrow ? 'Demain' : fmtDay(m.date))}</div>`; lastDay = dk; lastLeague = ''; }
    if (m.leagueKey !== lastLeague) { h += `<div class="league">${emo[m.leagueKey] || '⚽'} ${esc(m.leagueName)}</div>`; lastLeague = m.leagueKey; }
    h += matchRow(m, isFav(m), animate ? Math.min(nRow++, 12) : -1);
  }
  h += `<label class="toggle-line"><input type="checkbox" id="wx" ${state.winamaxOnly ? 'checked' : ''}> Seulement les matchs cotés sur Winamax</label>`;
  if (d.updatedAt) h += `<p class="foot">Mis à jour ${fmtDT(d.updatedAt)}</p>`;
  view.innerHTML = h;

  $('#q').oninput = (e) => { state.q = e.target.value; clearTimeout(drawHome._t); drawHome._t = setTimeout(() => { drawHome(); const i = $('#q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  view.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { state.day = b.dataset.day; drawHome(); });
  view.querySelectorAll('[data-league]').forEach(b => b.onclick = () => { state.league = b.dataset.league; saveUi(); drawHome(); });
  $('#wx').onchange = (e) => { state.winamaxOnly = e.target.checked; saveUi(); drawHome(); };
}

function matchRow(m, fav, idx = -1) {
  const live = LIVE.includes(m.status), done = DONE.includes(m.status);
  const time = live ? `<span class="live">● ${esc(m.status === 'HT' ? 'Mi-temps' : m.clock || 'En cours')}</span>` : done ? 'Terminé' : m.status === 'PST' ? 'Reporté' : fmtTime(m.date);
  const o = m.odds;
  const sc = (s) => ((live || done) && m.goals && m.goals[s] != null ? `<b class="sc ${live ? 'live-sc' : ''}">${m.goals[s]}</b>` : '');
  const tags = [];
  if (m.value) tags.push('<span class="tag val">Value</span>');
  if (m.alerts) tags.push(`<span class="tag warn">⚠ ${m.alerts} absence${m.alerts > 1 ? 's' : ''}</span>`);
  if (m.lineups) tags.push('<span class="tag ok">Compos officielles</span>');
  if (fav) tags.push('<span class="tag fav">★</span>');
  const btn = (x, l) => `<span class="ob"><small>${l}</small><b>${x && x.winamax ? odd(x.winamax) : '–'}</b></span>`;
  const flash = m.flashUntil && Date.now() < m.flashUntil ? 'flash' : '';
  return `<a class="mcard ${idx >= 0 ? 'rise' : ''} ${flash}" ${idx >= 0 ? `style="animation-delay:${idx * 35}ms"` : ''} href="#/match/${m.id}">
    <div class="mhead"><span class="${live ? '' : 'muted'}">${time}</span>${tags.length ? `<span class="tags">${tags.join('')}</span>` : ''}</div>
    <div class="mline">${logo(m.home.logo, 'lg-m')}<span class="tname">${esc(m.home.name)} <span class="homeico" title="à domicile">🏟️</span></span>${sc('home')}</div>
    <div class="mline">${logo(m.away.logo, 'lg-m')}<span class="tname">${esc(m.away.name)}</span>${sc('away')}</div>
    ${m.pick && m.status === 'NS' ? `<div class="pickbar">🔥 <b>Pari à prendre</b><span>${esc(m.pick.label)}</span><b class="pp-odd">${odd(m.pick.price)}</b></div>` : ''}
    ${o && !done ? `<div class="obar">${btn(o.home, esc(m.home.name))}${btn(o.draw, 'Nul')}${btn(o.away, esc(m.away.name))}</div>` : ''}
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
  liveMatch();
  let tick = 0; // toutes les 10 s pendant le match, sinon toutes les 60 s
  timersMatch.push(setInterval(() => { tick++; const isLive = matchData && LIVE.includes(matchData.fixture.status);
    if (!document.hidden && (isLive || tick % 6 === 0)) liveMatch(); }, 10e3));
  timersMatch.push(setInterval(() => { const el = $('#ago'); if (el && matchData && matchData.fixture.liveAt) el.textContent = agoText(matchData.fixture.liveAt); }, 1000));
}
let timersMatch = [];

const TABS = [['essentiel', 'Essentiel'], ['simuler', '🎯 Simuler'], ['paris', 'Cotes'], ['compos', 'Compos'], ['stats', 'Stats']];

function drawMatch() {
  clearTimers();
  const d = matchData, f = d.fixture;
  setHeader(f.leagueName, true);
  const live = LIVE.includes(f.status), done = DONE.includes(f.status);
  const favT = (t) => prefs.favTeams.includes(String(t.id));
  const team = (t, where) => `<div class="ht">${logo(t.logo, 'lg-l')}<div class="tn">${esc(t.name)}</div><div class="where">${where}</div><button class="star ${favT(t) ? 'on' : ''}" data-team="${esc(t.id)}" data-name="${esc(t.name)}" aria-label="Équipe favorite">★</button></div>`;
  view.innerHTML = `<div class="hero">
      ${team(f.home, '🏟️ Domicile')}
      <div class="hmid">${live || done ? `<div class="score ${f.flashUntil && Date.now() < f.flashUntil ? 'flash' : ''}">${f.goals.home ?? ''}<span>–</span>${f.goals.away ?? ''}</div><div class="${live ? 'live' : 'muted'}">${live ? '● ' + esc(f.status === 'HT' ? 'Mi-temps' : f.clock || 'En cours') : 'Terminé'}</div>` : `<div class="score">${fmtTime(f.date)}</div><div class="muted">${esc(fmtDay(f.date))}</div>`}</div>
      ${team(f.away, '✈️ Extérieur')}
    </div>
    ${(f.events || []).length ? `<div class="evs">${['home', 'away'].map(k => `<div class="${k}">${f.events.filter(e => e.team === String(f[k].id)).map(e => `<div>${e.red ? '🟥' : '⚽'} ${esc(e.who)}${e.pen ? ' (pén.)' : ''}${e.og ? ' (csc)' : ''} <span class="muted">${esc(e.min)}</span>${!e.red && !e.og && !e.pen && e.ast ? `<div class="muted small">🅰️ ${esc(e.ast)}</div>` : ''}</div>`).join('')}</div>`).join('')}</div>` : ''}
    ${live ? `<div class="ago">Score vérifié <span id="ago">${f.liveAt ? agoText(f.liveAt) : '…'}</span> · source ESPN</div>` : ''}
    <div class="utabs">${TABS.map(([k, l]) => `<button class="${state.matchTab === k ? 'on' : ''}" data-tab="${k}">${l}${k === 'compos' && d.lineups && d.lineups.available ? ' <i class="dot"></i>' : ''}</button>`).join('')}</div>
    <div id="tabc"></div>`;
  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.matchTab = b.dataset.tab; view.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b)); drawTab(); const c = $('#tabc'); c.classList.remove('fx'); void c.offsetWidth; c.classList.add('fx'); });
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
  c.innerHTML = ({ essentiel: tabEssentiel, simuler: tabSimuler, paris: tabParis, compos: tabCompos, stats: tabStats }[t] || tabEssentiel)();
  if (t === 'simuler') bindSimuler();
  c.querySelectorAll('[data-addbet]').forEach(b => b.onclick = (e) => { e.preventDefault(); openBetSheet(JSON.parse(b.dataset.addbet)); });
  c.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { state.matchTab = b.dataset.goto; drawMatch(); });
  c.querySelectorAll('[data-formn]').forEach(b => b.onclick = () => { state.formN = +b.dataset.formn; saveUi(); drawTab(); });
  c.querySelectorAll('[data-luteam]').forEach(b => b.onclick = () => { state.luTeam = b.dataset.luteam; drawTab(); });
  c.querySelectorAll('[data-stteam]').forEach(b => b.onclick = () => { state.stTeam = b.dataset.stteam; drawTab(); });
  c.querySelectorAll('[data-tbl]').forEach(b => b.onclick = () => { state.tblMode = b.dataset.tbl; drawTab(); });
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
  let h = '';
  if (f.stats && (LIVE.includes(f.status) || DONE.includes(f.status))) h += statsCard(f.stats, LIVE.includes(f.status) ? '🔴 Statistiques en direct' : 'Statistiques du match');
  if (d.pick && f.status === 'NS') h += `<div class="card pickcard"><div class="pk-title">🔥 Pari à prendre</div>
    <div class="pk-sel">${esc(d.pick.label)} <small>· ${esc(d.pick.market)}</small></div>
    <div class="pk-odd">${odd(d.pick.price)} <small>Winamax</small></div>
    <div class="kv"><span>Mon modèle</span><b>${pct(d.pick.model)}</b></div><div class="kv"><span>Marché</span><b>${pct(d.pick.marketAvg)}</b></div>
    <p class="muted small">Sélection automatique : probabilité du modèle ≥ 50 %, au moins 4 pts au-dessus du marché, cote entre 1,40 et 2,60, fiabilité moyenne ou forte, peu d'absences. Ce n'est jamais une garantie.</p></div>`;
  if (p && p.prono) {
    const t = pronoText({ model: p, prono: p.prono }, f.home.name, f.away.name);
    h += `<div class="card prono-main"><h3>🔮 ${p.source === 'market' ? 'Prono basé sur les cotes' : 'Prono du modèle'}</h3><div class="pm-who">${esc(t.who)}</div>
      <div class="pm-score">${esc(t.score)}</div><div class="muted small">${pct(t.prob)} de chances · ${t.sure ? 'le modèle est confiant' : 'match serré : favori ou nul'}</div></div>`;
  }
  h += alertsBlock(true);
  if (p && p.source !== 'market') {
    const col = (s, l, prob) => {
      const o = out(s), wx = o && o.books.find(b => b.key === 'winamax_fr');
      const e = o && o.edge;
      return `<div class="pc ${e != null && e >= 0.05 && p.reliability !== 'faible' ? 'good' : ''}"><div class="pl">${l}</div><div class="pv">${pct(prob)}</div>
        <div class="pm">${o && o.marketAvg != null ? 'marché ' + pct(o.marketAvg) : '&nbsp;'}</div>
        <div class="po">${wx ? odd(wx.price) : '–'}</div></div>`;
    };
    h += `<div class="card">
      <div class="row between"><h3>Mon modèle</h3><span class="badge ${p.reliability}">fiabilité ${({ fort: 'forte', moyen: 'moyenne', faible: 'faible' })[p.reliability] || p.reliability}</span></div>
      <div class="p3">${col('home', esc(f.home.name), p.home)}${col('draw', 'Nul', p.draw)}${col('away', esc(f.away.name), p.away)}</div>
      <div class="muted small center" style="margin-top:8px">Cote Winamax en bas · encadré rouge = le modèle voit ≥ 5 pts de plus que le marché (jamais affiché si la fiabilité est faible)</div>
    </div>`;
  } else {
    // Pas de modèle : on affiche quand même les cotes et l'avis du marché
    const col = (side, l) => { const o = out(side), wx = o && o.books.find(b => b.key === 'winamax_fr');
      return `<div class="pc"><div class="pl">${l}</div><div class="pv">${o && o.marketAvg != null ? pct(o.marketAvg) : '–'}</div><div class="pm">selon le marché</div><div class="po">${wx ? odd(wx.price) : '–'}</div></div>`; };
    h += `<div class="card"><h3>Cotes Winamax</h3>${h2h ? `<div class="p3">${col('home', esc(f.home.name))}${col('draw', 'Nul')}${col('away', esc(f.away.name))}</div>` : '<p class="muted">Cotes pas encore relevées.</p>'}
      <p class="muted small" style="margin-top:10px">Mon modèle : indisponible${d.errors && d.errors.model ? ' (' + esc(d.errors.model.toLowerCase()) + ')' : ''}.${p && p.source === 'market' ? ' Le prono, le score et les stats ci-dessous sont donc tirés des cotes des bookmakers.' : ''}</p></div>`;
  }
  const where = [f.venue, f.city].filter(Boolean).join(', ');
  if ((d.analysis && d.analysis.length) || where) h += `<div class="card"><h3>En bref</h3>
    ${where ? `<div class="venue">🏟️ <b>${esc(where)}</b><span class="muted"> · ${esc(fmtDay(f.date))} à ${fmtTime(f.date)}</span>${f.referee ? `<div class="muted small">Arbitre : ${esc(f.referee)}</div>` : ''}</div>` : ''}
    <ul class="analysis">${(d.analysis || []).map(l => `<li class="${l.type}">${esc(l.text)}</li>`).join('')}</ul></div>`;
  if (p) h += `<div class="card"><div class="kv"><span>Buts attendus</span><b>${p.xgHome.toFixed(1).replace('.', ',')} – ${p.xgAway.toFixed(1).replace('.', ',')}</b></div>
    <div class="kv"><span>Plus de 2,5 buts</span><b>${pct(p.over25)}</b></div><div class="kv"><span>Les deux équipes marquent</span><b>${pct(p.btts)}</b></div>
    ${p.prono ? `<div class="kv"><span>Score prédit</span><b>${esc(p.prono.score)}</b></div>` : ''}</div>`;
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
          <span class="ov ${e != null && e >= 0.05 && d.prediction && d.prediction.reliability !== 'faible' ? 'good' : ''}">${wx ? odd(wx.price) : odd(o.best && o.best.price)}</span>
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

// Maillot (SVG) coloré aux couleurs de l'équipe
function jersey(color, num, dim) {
  const c = /^[0-9a-f]{6}$/i.test(color || '') ? '#' + color : '#5b6b80';
  const light = (() => { const h = c.slice(1); const r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16); return (r * 299 + g * 587 + b * 114) / 1000 > 150; })();
  return `<svg viewBox="0 0 60 56" class="jer ${dim ? 'dim' : ''}" aria-hidden="true"><path d="M20 3 L8 8 L1 20 L10 26 L13 22 L13 53 L47 53 L47 22 L50 26 L59 20 L52 8 L40 3 Q30 11 20 3 Z" fill="${c}" stroke="rgba(0,0,0,.35)" stroke-width="1.5"/>
    <text x="30" y="41" text-anchor="middle" font-size="19" font-weight="800" fill="${light ? '#111' : '#fff'}" font-family="system-ui,sans-serif">${esc(num ?? '')}</text></svg>`;
}
// Répartit les 11 titulaires en lignes selon la formation (ex. 4-2-3-1)
function pitchRows(t) {
  const xi = t.startXI.slice();
  const P = (p) => String(p.pos || '').toUpperCase();
  const gk = xi.find(p => P(p) === 'G' || P(p) === 'GK') || xi.find(p => p.place === 1) || xi[0];
  const out = xi.filter(p => p !== gk);
  const OPTA = { 2: 1, 3: 1, 4: 2, 5: 1, 6: 1, 7: 3, 8: 3, 9: 5, 10: 4, 11: 3 };
  const cat = (p) => { const a = P(p);
    if (/DM/.test(a)) return 2; if (/AM/.test(a)) return 4;
    if (/^(CB|CD|LB|RB|D|SW|LWB|RWB|LCB|RCB)/.test(a) || /B$/.test(a)) return 1;
    if (/^(F|CF|ST|S)$/.test(a)) return 6; // avant-centre : toujours le plus avancé
    if (/^(F|CF|ST|S|LF|RF|LW|RW|W)/.test(a)) return 5; if (/M/.test(a)) return 3;
    return OPTA[p.place] || 3; };
  // 0 = couloir gauche, 1 = axe gauche, 2 = axe, 3 = axe droit, 4 = couloir droit
  const side = (p) => { const a = P(p); if (/^L/.test(a)) return 0; if (/-L$/.test(a)) return 1; if (/^R/.test(a)) return 4; if (/-R$/.test(a)) return 3; return { 3: 0, 11: 0, 2: 4, 7: 4 }[p.place] ?? 2; };
  out.sort((a, b) => cat(a) - cat(b) || (a.place || 0) - (b.place || 0));
  let sizes = String(t.formation || '').split('-').map(Number).filter(n => n > 0);
  if (sizes.reduce((a, b) => a + b, 0) !== out.length) { const g = {}; out.forEach(p => { g[cat(p)] = (g[cat(p)] || 0) + 1; }); sizes = Object.keys(g).sort().map(k => g[k]); }
  const rows = []; let i = 0;
  for (const n of sizes) { rows.push(out.slice(i, i + n).sort((a, b) => side(a) - side(b))); i += n; }
  return [[gk], ...rows];
}
function pitchHTML(t, injuredNames) {
  const rows = pitchRows(t).reverse(); // attaque en haut, gardien en bas
  return `<div class="pitch"><div class="pl-box top"></div><div class="pl-mid"></div><div class="pl-box bot"></div>
    ${rows.map(r => `<div class="prow">${r.map(p => `<div class="pp ${p.out ? 'out' : ''}"><div class="jw">${jersey(t.color, p.number, p.out)}${p.icons ? `<div class="picons">${p.icons}</div>` : ''}</div><div class="pn">${esc(lastName(p))}</div>${p.out ? '<div class="ptag">absent</div>' : p.tag ? `<div class="ptag ${p.tagCls || ''}">${esc(p.tag)}</div>` : ''}</div>`).join('')}</div>`).join('')}
  </div>`;
}
const lastName = (p) => { const n = p.short || p.name || ''; const parts = n.split(' '); return parts.length > 1 && parts[0].endsWith('.') ? parts.slice(1).join(' ') : n; };

function tabCompos() {
  const d = matchData, f = d.fixture, lu = d.lineups;
  const official = lu && lu.available;
  const src = official ? lu.teams : (d.probable && d.probable.teams) || [];
  const side = state.luTeam === 'away' ? 'away' : 'home';
  const tm = src.find(t => t && t.teamId === String(f[side].id));
  let h = `<div class="lu-head ${official ? 'off' : 'prob'}">${official ? '✅ Compos officielles' : 'Compos probables'}</div>`;
  h += `<div class="teamtoggle">${['home', 'away'].map(k => `<button class="${side === k ? 'on' : ''}" data-luteam="${k}">${logo(f[k].logo, 'lg-s')} ${esc(f[k].name)}</button>`).join('')}</div>`;
  if (!tm) {
    h += `<div class="card center"><p>${official ? '' : 'Pas encore de compo probable pour cette équipe (aucun match récent trouvé).'}</p></div>`;
  } else {
    h += `<div class="formation">${esc(tm.formation || '')}</div>` + pitchHTML(tm);
    if (!official && tm.basedOn) h += `<p class="foot">Basée sur le dernier match (${fmtShort(tm.basedOn.date)} contre ${esc(tm.basedOn.opp)})${tm.startXI.some(p => p.out) ? ', les joueurs déclarés absents sont grisés' : ''}. Remplacée automatiquement par la compo officielle dès sa sortie.</p>`;
    if (official && tm.subs && tm.subs.length) {
      const miss = new Set((tm.missingRegulars || []).map(p => p.name));
      h += `<div class="card"><h3>Remplaçants</h3><div class="subs">${tm.subs.map(p => `<div class="${miss.has(p.name) ? 'warn-row' : ''}"><span class="n">${esc(p.number ?? '')}</span>${esc(p.name)}${miss.has(p.name) ? ' <small>· titulaire habituel</small>' : ''}</div>`).join('')}</div></div>`;
    }
  }
  if (!official && f.status === 'NS') h += `<div class="card center"><div class="muted">Compos officielles dans</div><div class="countdown" id="cd">–</div><div class="muted small">estimation ≈ 1 h avant le coup d'envoi</div></div>`;
  h += alertsBlock(false);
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

function formBlock(team, s) {
  if (!s || !s.n) return `<div class="card"><p class="muted">Forme indisponible.</p></div>`;
  const w = (x) => (x / s.n * 100).toFixed(1);
  return `<div class="card">
    <div class="ftitle">${s.n} derniers matchs</div>
    <div class="fbar"><i class="V" style="width:${w(s.V)}%"></i><i class="N" style="width:${w(s.N)}%"></i><i class="D" style="width:${w(s.D)}%"></i></div>
    <div class="fcount"><div class="V"><b>${s.V}</b><small>Victoires</small></div><div class="N"><b>${s.N}</b><small>Nuls</small></div><div class="D"><b>${s.D}</b><small>Défaites</small></div></div>
    <div class="fstats"><div><b>${(s.gf / s.n).toFixed(1).replace('.', ',')}</b><small>buts marqués / m.</small></div><div><b>${(s.ga / s.n).toFixed(1).replace('.', ',')}</b><small>encaissés / m.</small></div><div><b>${s.list.filter(m => m.gf > 0).length}/${s.n}</b><small>a marqué (+0,5 but)</small></div><div><b>${s.btts}/${s.n}</b><small>les 2 marquent</small></div></div>
  </div>
  ${s.list.map(m => `<a class="gamerow" href="#/past/${esc(m.id)}?s=${esc([m.slug, matchData.fixture.slug].filter(Boolean).join(','))}"><div class="gdate">${F({ day: '2-digit', month: '2-digit' }).format(new Date(m.date))}</div>
    <div class="gteams"><div class="${m.home ? 'me' : ''}">${esc(m.home ? team.name : m.opp.name)}<b>${m.home ? m.gf : m.ga}</b></div><div class="${!m.home ? 'me' : ''}">${esc(m.home ? m.opp.name : team.name)}<b>${m.home ? m.ga : m.gf}</b></div></div>
    <div class="gres ${m.res}">${m.res}</div><span class="chev">›</span></a>`).join('')}`;
}

function tabStats() {
  const d = matchData, f = d.fixture;
  const k = state.stTeam || 'home';
  let h = `<div class="teamtoggle three">${[['home', f.home.name], ['away', f.away.name], ['h2h', 'Face-à-face'], ['table', 'Classement']].map(([key, l]) => `<button class="${k === key ? 'on' : ''}" data-stteam="${key}">${esc(l)}</button>`).join('')}</div>`;
  if (k === 'home' || k === 'away') {
    h += `<div class="chips">${[5, 10].map(n => `<button class="chip ${state.formN === n ? 'on' : ''}" data-formn="${n}">${n} derniers</button>`).join('')}</div>`;
    h += formBlock(f[k], d.form && d.form[k + state.formN]);
    const row = (d.rows && d.rows[k + 'Season']) || (d.rows && d.rows[k]);
    if (row && row.home && row.away) h += `<div class="card"><h3>Cette saison${row.league ? ' · ' + esc(row.league) : ''}</h3><div class="kv"><span>À domicile</span><b>${row.home.win}V ${row.home.draw}N ${row.home.lose}D · ${row.home.goals.for}-${row.home.goals.against}</b></div><div class="kv"><span>À l'extérieur</span><b>${row.away.win}V ${row.away.draw}N ${row.away.lose}D · ${row.away.goals.for}-${row.away.goals.against}</b></div></div>`;
  } else if (k === 'h2h') {
    if (!d.h2h || !d.h2h.length) h += '<div class="card"><p class="muted">Aucune confrontation récente trouvée.</p></div>';
    else {
      let w = 0, dr = 0, l = 0;
      for (const m of d.h2h) { const hg = m.home.id === f.home.id ? m.goals.home : m.goals.away, ag = m.home.id === f.home.id ? m.goals.away : m.goals.home; if (hg > ag) w++; else if (hg === ag) dr++; else l++; }
      h += `<div class="card"><div class="fcount"><div class="V"><b>${w}</b><small>${esc(f.home.name)}</small></div><div class="N"><b>${dr}</b><small>Nuls</small></div><div class="D"><b>${l}</b><small>${esc(f.away.name)}</small></div></div></div>`;
      h += d.h2h.map(m => `<div class="gamerow"><div class="gdate">${fmtShort(m.date)}</div><div class="gteams"><div>${esc(m.home.name)}<b>${m.goals.home}</b></div><div>${esc(m.away.name)}<b>${m.goals.away}</b></div></div></div>`).join('');
    }
  } else {
    if (!d.standings || !d.standings.length) h += '<div class="card"><p class="muted">Classement indisponible.</p></div>';
    else {
      const mode = state.tblMode || 'all';
      const ids = [String(f.home.id), String(f.away.id)];
      const rows = d.standings.map(r => { const x = mode === 'all' ? r.all : r[mode]; return x ? { r, x, pts: mode === 'all' ? r.points : x.win * 3 + x.draw } : null; }).filter(Boolean);
      if (mode !== 'all') rows.sort((a, b) => b.pts - a.pts || (b.x.goals.for - b.x.goals.against) - (a.x.goals.for - a.x.goals.against));
      h += `<div class="chips">${[['all', 'Tous'], ['home', 'Domicile'], ['away', 'Extérieur']].map(([m, l]) => `<button class="chip ${mode === m ? 'on' : ''}" data-tbl="${m}">${l}</button>`).join('')}</div>
        <div class="card tscroll"><table class="stand"><tr><th>#</th><th class="l">Équipe</th><th>MJ</th><th>V</th><th>N</th><th>D</th><th>B</th><th>Pts</th></tr>
        ${rows.map((o, i) => `<tr class="${ids.includes(String(o.r.team.id)) ? 'hl' : ''}"><td>${mode === 'all' ? o.r.rank : i + 1}</td><td class="l">${logo(o.r.team.logo, 'lg-xs')} ${esc(o.r.team.name)}</td><td>${o.x.played}</td><td>${o.x.win}</td><td>${o.x.draw}</td><td>${o.x.lose}</td><td>${o.x.goals.for}:${o.x.goals.against}</td><td><b>${o.pts}</b></td></tr>`).join('')}
        </table></div>`;
    }
  }
  return h;
}

const STAT_ROWS = [['possessionPct', 'Possession', '%'], ['totalShots', 'Tirs'], ['shotsOnTarget', 'Tirs cadrés'], ['wonCorners', 'Corners'], ['offsides', 'Hors-jeu'], ['foulsCommitted', 'Fautes'], ['yellowCards', 'Cartons jaunes'], ['redCards', 'Cartons rouges'], ['saves', 'Arrêts']];
function statsFrom(j, tidH, tidA) {
  const bt = (j.boxscore && j.boxscore.teams) || [];
  const one = (tid) => { const t = bt.find(x => String(x.team.id) === String(tid)); return Object.fromEntries(((t && t.statistics) || []).map(x => [x.name, x.displayValue])); };
  return { home: one(tidH), away: one(tidA) };
}
function statsCard(st, title = 'Statistiques') {
  if (!st) return '';
  const rows = STAT_ROWS.filter(([k]) => st.home[k] != null && st.away[k] != null);
  if (!rows.length) return '';
  return `<div class="card"><h3>${title}</h3>${rows.map(([k, l, u]) => { const a = parseFloat(st.home[k]) || 0, b = parseFloat(st.away[k]) || 0, tot = a + b || 1;
    return `<div class="statrow"><div class="sv">${esc(st.home[k])}${u || ''}</div><div class="grow"><div class="sl">${l}</div><div class="sbar"><i style="width:${a / tot * 100}%"></i><i style="width:${b / tot * 100}%"></i></div></div><div class="sv">${esc(st.away[k])}${u || ''}</div></div>`; }).join('')}</div>`;
}
const LEAGUE_FR = { 'UEFA Champions League': 'Ligue des champions', 'UEFA Europa League': 'Ligue Europa', 'UEFA Conference League': 'Conference League', 'UEFA Europa Conference League': 'Conference League',
  'German DFB Pokal': "Coupe d'Allemagne", 'Spanish Copa del Rey': 'Coupe du Roi', 'English FA Cup': 'FA Cup', 'English Carabao Cup': 'Coupe de la Ligue anglaise', 'Coupe de France': 'Coupe de France', 'Italian Coppa Italia': "Coupe d'Italie" };
const leagueFr = (n) => LEAGUE_FR[n] || String(n || '').replace(/^(German|English|Spanish|Italian|French|Turkish|Portuguese|Dutch) /, '').replace(/^LALIGA$/i, 'LaLiga');

// ---------- Match passé (détail lu directement chez ESPN) ----------
async function renderPast(id, slugs) {
  setHeader('Match', true);
  view.innerHTML = '<div class="skeleton" style="height:150px"></div>' + '<div class="skeleton"></div>'.repeat(3);
  const get = async (url) => { try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; } };
  let j = null, slug = null;
  for (const sl of [...new Set([...slugs, 'all'])]) { const x = await get(`${ESPN}/${sl}/summary?event=${id}`); if (x && x.header) { j = x; slug = sl; break; } }
  if (!j) { view.innerHTML = '<div class="card"><p>Détail de ce match indisponible chez ESPN.</p></div>'; return; }
  if (j.header.league && j.header.league.slug) slug = j.header.league.slug;
  const comp = j.header.competitions[0];
  const side = (k) => comp.competitors.find(c => c.homeAway === k);
  const H = side('home'), A = side('away');
  const tl = (c) => (c.team.logos && c.team.logos[0] && c.team.logos[0].href) || c.team.logo || '';
  const nm = (c) => c.team.shortDisplayName || c.team.displayName;
  setHeader(leagueFr(j.header.league && j.header.league.name) || 'Match', true);
  const venue = j.gameInfo && j.gameInfo.venue;
  const sH = +H.score, sA = +A.score;

  // Événements
  const evs = (j.keyEvents || []).filter(e => e.scoringPlay || /card|penalty/i.test((e.type && e.type.text) || ''));
  const who = (e, k = 0) => (e.participants && e.participants[k] && e.participants[k].athlete && e.participants[k].athlete.displayName) || '';
  const goals = evs.filter(e => e.scoringPlay);
  const cards = {}; // joueur -> 'yellow' | 'red'
  for (const e of evs) { const t = (e.type && e.type.text) || ''; if (/card/i.test(t)) cards[who(e)] = /red/i.test(t) ? 'red' : (cards[who(e)] === 'yellow' && /yellow/i.test(t) ? 'red' : 'yellow'); }
  const scorers = {}, assists = {}; for (const e of goals) if (!/own goal/i.test((e.type && e.type.text) || '')) { scorers[who(e)] = (scorers[who(e)] || 0) + 1; if (who(e, 1)) assists[who(e, 1)] = (assists[who(e, 1)] || 0) + 1; }
  // Remplacements et blessures (commentaire ESPN : « X replaces Y because of an injury »)
  const subs = {}, injured = {};
  for (const c of j.commentary || []) {
    const m = /Substitution, .+?\. (.+?) replaces (.+?)(?: because of an injury)?\.\s*$/.exec(c.text || '');
    if (m) { subs[m[2]] = (c.time && c.time.displayValue) || ''; if (/because of an injury/.test(c.text)) injured[m[2]] = true; }
  }

  // Statistiques
  const bt = (j.boxscore && j.boxscore.teams) || [];
  const st = (c) => { const t = bt.find(x => String(x.team.id) === String(c.team.id)); return Object.fromEntries(((t && t.statistics) || []).map(x => [x.name, x.displayValue])); };
  const stH = st(H), stA = st(A);

  // Résumé en français, construit uniquement à partir des données du match
  const res = sH > sA ? `${nm(H)} bat ${nm(A)} ${sH}-${sA}` : sH < sA ? `${nm(A)} s'impose ${sA}-${sH} chez ${nm(H)}` : `${nm(H)} et ${nm(A)} se quittent sur un nul ${sH}-${sA}`;
  const parts = [`${res}${venue && venue.fullName ? ` (${venue.fullName})` : ''}.`];
  if (goals.length) parts.push('Buts : ' + goals.map(e => `${who(e)} ${(e.clock && e.clock.displayValue) || ''}${/own goal/i.test(e.type.text) ? ' (csc)' : /penalty/i.test(e.type.text) ? ' (pén.)' : who(e, 1) ? ` (passe de ${who(e, 1)})` : ''}`).join(', ') + '.');
  if (stH.possessionPct && stA.possessionPct) parts.push(`Possession ${stH.possessionPct} % – ${stA.possessionPct} %${stH.totalShots ? `, tirs ${stH.totalShots} – ${stA.totalShots}` : ''}${stH.shotsOnTarget ? ` (cadrés ${stH.shotsOnTarget} – ${stA.shotsOnTarget})` : ''}.`);
  const nY = Object.values(cards).filter(c => c === 'yellow').length, nR = Object.values(cards).filter(c => c === 'red').length;
  if (nY || nR) parts.push(`${nY ? nY + ' carton' + (nY > 1 ? 's' : '') + ' jaune' + (nY > 1 ? 's' : '') : ''}${nY && nR ? ', ' : ''}${nR ? nR + ' carton' + (nR > 1 ? 's' : '') + ' rouge' + (nR > 1 ? 's' : '') : ''}.`);
  const inj = Object.keys(injured); if (inj.length) parts.push(`Sorti${inj.length > 1 ? 's' : ''} sur blessure : ${inj.join(', ')}.`);

  let h = `<div class="hero"><div class="ht">${logo(tl(H), 'lg-l')}<div class="tn">${esc(nm(H))}</div><div class="where">🏟️ Domicile</div></div>
    <div class="hmid"><div class="score">${esc(H.score ?? '')}<span>–</span>${esc(A.score ?? '')}</div><div class="muted">${esc(fmtDay(comp.date))}</div></div>
    <div class="ht">${logo(tl(A), 'lg-l')}<div class="tn">${esc(nm(A))}</div><div class="where">✈️ Extérieur</div></div></div>`;
  if (venue) h += `<p class="foot">🏟️ ${esc([venue.fullName, venue.address && venue.address.city].filter(Boolean).join(', '))}${j.gameInfo.attendance ? ' · ' + j.gameInfo.attendance.toLocaleString('fr-FR') + ' spectateurs' : ''}</p>`;
  h += `<div class="card"><h3>Résumé</h3><p style="margin:0">${esc(parts.join(' '))}</p></div>`;
  if (evs.length) h += `<div class="card"><h3>Buts et cartons</h3>${evs.map(e => {
    const t = (e.type && e.type.text) || '', home = e.team && String(e.team.id) === String(H.team.id);
    const ic = e.scoringPlay ? '⚽' : /red/i.test(t) ? '🟥' : /yellow/i.test(t) ? '🟨' : '•';
    const extra = /own goal/i.test(t) ? ' (csc)' : /penalty/i.test(t) && e.scoringPlay ? ' (pén.)' : '';
    const ast = e.scoringPlay && !/own goal|penalty/i.test(t) && who(e, 1) ? `<div class="muted small">🅰️ ${esc(who(e, 1))}</div>` : '';
    return `<div class="tl ${home ? 'h' : 'a'}"><span class="tl-min">${esc((e.clock && e.clock.displayValue) || '')}</span><span>${ic} ${esc(who(e))}${extra}${ast}</span></div>`; }).join('')}</div>`;
  h += statsCard({ home: stH, away: stA });
  h += '<div id="lus"></div>';
  view.innerHTML = h;

  // Compos : titulaires habituels (3 matchs précédents de l'équipe dans la même compétition)
  const ros = (j.rosters || []).filter(r => r.roster && r.roster.some(p => p.starter));
  const colorOf = (tid) => { const c = comp.competitors.find(x => String(x.team.id) === String(tid)); return (c && c.team.color) || null; };
  const usual = async (tid) => {
    const sch = slug && await get(`${ESPN}/${slug}/teams/${tid}/schedule`);
    const prev = ((sch && sch.events) || []).filter(e => e.competitions && e.competitions[0].status && e.competitions[0].status.type.completed && Date.parse(e.date) < Date.parse(comp.date)).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 3);
    const count = {}; let n = 0;
    for (const e of prev) { const x = await get(`${ESPN}/${slug}/summary?event=${e.id}`); const r = x && (x.rosters || []).find(r => String(r.team.id) === String(tid)); if (!r || !r.roster) continue; n++; for (const p of r.roster) if (p.starter) count[p.athlete.displayName] = (count[p.athlete.displayName] || 0) + 1; }
    return n >= 2 ? { count, n } : null;
  };
  const blocks = await Promise.all(ros.map(async r => {
    const u = await usual(r.team.id);
    const xi = r.roster.filter(p => p.starter).map(p => {
      const n = p.athlete.displayName;
      const icons = [scorers[n] ? '⚽'.repeat(Math.min(scorers[n], 3)) : '', assists[n] ? '🅰️'.repeat(Math.min(assists[n], 3)) : '', cards[n] === 'red' ? '🟥' : cards[n] === 'yellow' ? '🟨' : '', injured[n] ? '🤕' : subs[n] != null || p.subbedOut ? '↓' : ''].join('');
      const regular = u ? (u.count[n] || 0) >= 2 : null;
      return { name: n, short: p.athlete.shortName || n, number: p.jersey, pos: p.position && p.position.abbreviation, place: p.formationPlace ? +p.formationPlace : null,
        icons, tag: injured[n] ? `blessé ${subs[n] || ''}`.trim() : regular === false ? 'remplaçant habituel' : '', tagCls: injured[n] ? 'inj' : 'rot' };
    });
    let head = '';
    if (u) {
      const nReg = xi.filter(p => (u.count[p.name] || 0) >= 2).length;
      const missing = Object.entries(u.count).filter(([n, c]) => c >= 2 && !xi.some(p => p.name === n)).map(([n]) => n);
      head = `<div class="xi-type ${nReg >= 9 ? 'ok' : nReg <= 6 ? 'rot' : ''}">${nReg >= 9 ? '✅ Équipe type' : nReg <= 6 ? '🔄 Équipe remaniée' : '↔️ Quelques changements'} : ${nReg}/11 titulaires habituels</div>
        ${missing.length ? `<div class="muted small" style="margin-bottom:8px">Titulaires habituels absents du onze : ${esc(missing.join(', '))}</div>` : ''}`;
    }
    return `<div class="card"><div class="row between"><h3>${esc(r.team.shortDisplayName || r.team.displayName)}</h3><span class="badge">${esc(r.formation || '')}</span></div>${head}
      ${pitchHTML({ formation: r.formation, color: r.team.color || colorOf(r.team.id), startXI: xi })}</div>`;
  }));
  const box = $('#lus');
  if (box) box.innerHTML = blocks.join('') + (ros.length ? '<p class="foot">⚽ but · 🅰️ passe décisive · 🟨 carton jaune · 🟥 rouge · ↓ remplacé · 🤕 sorti sur blessure. « Titulaire habituel » = titulaire lors d\'au moins 2 des 3 matchs précédents. Notes des joueurs : non disponibles gratuitement.</p>' : '');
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

// ---------- Prono du modèle ----------
const SURE = 0.6; // au-dessus : « gagne » ; en dessous : « ou nul »
function pronoText(p, home, away) {
  const m = p.model;
  const fav = m.home >= m.away ? 'home' : 'away';
  const name = fav === 'home' ? home : away;
  const sure = m[fav] >= SURE;
  return { fav, sure, who: sure ? `${name} gagne` : `${name} ou nul`, prob: sure ? m[fav] : m[fav] + m.draw,
    score: p.prono && p.prono.score };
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
  s.exactN = done.filter(p => p.prono && p.prono.score).length;
  s.exact = done.filter(p => p.prono && p.prono.score === `${p.result.home}-${p.result.away}`).length;
  if (s.n) s.brier /= s.n;
  return s;
}

// Tous les pronos d'un match, façon ticket
function selections(p) {
  const m = p.model, o = p.odds || {}, H = p.home, A = p.away;
  const t = pronoText(p, H, A);
  const out = [];
  // Toujours le favori : « gagne » si le modèle est sûr (≥ 60 %), sinon « ou nul »
  const favWins = (r) => (t.fav === 'home' ? r.home > r.away : r.away > r.home);
  if (t.sure) out.push({ type: 'Résultat', label: t.who, prob: t.prob, odds: o[t.fav], win: favWins });
  else out.push({ type: 'Double chance', label: t.who, prob: t.prob, odds: null, win: (r) => favWins(r) || r.home === r.away });
  if (m.over25 != null) {
    const over = m.over25 >= 0.5;
    out.push({ type: 'Nombre de buts', label: over ? 'Plus de 2,5 buts' : 'Moins de 2,5 buts', prob: over ? m.over25 : 1 - m.over25, odds: over ? o.over25 : o.under25,
      win: (r) => (r.home + r.away > 2.5) === over });
  }
  if (m.btts != null) {
    const yes = m.btts >= 0.5;
    out.push({ type: 'Les deux équipes marquent', label: yes ? 'Oui' : 'Non', prob: yes ? m.btts : 1 - m.btts, odds: yes ? o.bttsYes : o.bttsNo,
      win: (r) => (r.home > 0 && r.away > 0) === yes });
  }
  if (p.prono && p.prono.score) out.push({ type: 'Score exact', label: p.prono.score, prob: p.prono.scoreProb, odds: null,
    win: (r) => `${r.home}-${r.away}` === p.prono.score });
  return out;
}

async function renderHistory() {
  setHeader('Pronos du modèle', false);
  view.innerHTML = '<div class="skeleton"></div>'.repeat(3);
  const all = await getData('predictions.json', true);
  const now = Date.now();
  const preds = Object.values(all);
  const cat = (p) => (p.result ? 'done' : p.ts > now ? 'next' : 'live');
  const mode = state.histMode || 'next';
  const counts = { next: 0, live: 0, done: 0 };
  for (const p of preds) counts[cat(p)]++;
  // Bilan par type de prono
  const tally = {};
  for (const p of preds) if (p.result && !p.result.void && p.source !== 'market') for (const x of selections(p)) {
    tally[x.type] = tally[x.type] || { ok: 0, n: 0 }; tally[x.type].n++; if (x.win(p.result)) tally[x.type].ok++;
  }
  let h = `<div class="card"><h3>Bilan du modèle</h3>
    <p class="muted small" style="margin:0 0 8px">Hors pronos « basés sur les cotes ».</p>
    ${Object.keys(tally).length ? Object.entries(tally).map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><b>${pct(v.ok / v.n)} <small class="muted">(${v.ok}/${v.n})</small></b></div>`).join('') : '<p class="muted">Pas encore de match terminé.</p>'}
  </div>
  <div class="teamtoggle">${[['next', '📅 À venir'], ['live', '🔴 En cours'], ['done', '🏁 Terminés']].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-hm="${k}">${l} <small>(${counts[k]})</small></button>`).join('')}</div>`;
  const list = preds.filter(p => cat(p) === mode).sort((a, b) => (mode === 'done' ? b.ts - a.ts : a.ts - b.ts)).slice(0, 120);
  const relTxt = { fort: 'fiabilité forte', moyen: 'fiabilité moyenne', faible: 'fiabilité faible' };
  for (const p of list) {
    const r = p.result && !p.result.void ? p.result : null;
    const sels = selections(p);
    const nOk = r ? sels.filter(x => x.win(r)).length : 0;
    h += `<a class="ticket" href="#/match/${esc(p.id)}">
      <div class="tk-head"><span>${fmtDT(p.ts)}</span>${p.source === 'market' ? '<span class="badge">📊 prono basé sur les cotes</span>' : p.reliability ? `<span class="badge ${p.reliability}">${relTxt[p.reliability] || p.reliability}</span>` : ''}</div>
      <div class="tk-match"><span>${esc(p.home)}</span><b>${r ? `${r.home} – ${r.away}` : p.result && p.result.void ? 'annulé' : 'vs'}</b><span>${esc(p.away)}</span></div>
      ${sels.map(x => { const st = r ? (x.win(r) ? 'ok' : 'ko') : ''; return `<div class="tk-sel ${st}">
        <div class="grow"><div class="tk-type">${esc(x.type)}</div><div class="tk-label">${esc(x.label)}</div></div>
        <div class="tk-right"><div class="tk-prob">${pct(x.prob)}</div>${x.odds ? `<div class="tk-odd">${odd(x.odds)}</div>` : ''}</div>
        ${r ? `<div class="tk-st">${x.win(r) ? '✓' : '✗'}</div>` : ''}</div>`; }).join('')}
      ${r ? `<div class="tk-foot">${nOk}/${sels.length} pronos gagnants</div>` : ''}
    </a>`;
  }
  if (!list.length) h += `<div class="empty">${mode === 'next' ? 'Aucun prono à venir.' : mode === 'live' ? 'Aucun match en cours.' : 'Pas encore de match terminé.'}</div>`;
  h += '<p class="foot">Pronos figés au coup d\'envoi. % = probabilité selon le modèle · cote Winamax au moment du prono quand elle est connue.</p>';
  view.innerHTML = h;
  view.querySelectorAll('[data-hm]').forEach(b => b.onclick = () => { state.histMode = b.dataset.hm; renderHistory(); });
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

// ---------- Simulateur de paris ----------
// Probabilités exactes par la grille de scores (Poisson) pour les paris « match » ;
// estimation par les buts/passes de la saison pour les paris « joueur ».
function poissonGrid(lh, la, max = 10) {
  const P = (k, l) => { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; };
  const g = []; for (let i = 0; i <= max; i++) { g[i] = []; for (let j = 0; j <= max; j++) g[i][j] = P(i, lh) * P(j, la); }
  return g;
}
const SEL_TEST = {
  res: (s, i, j) => (s.v === 'home' ? i > j : s.v === 'away' ? j > i : i === j),
  dc: (s, i, j) => (s.v === 'home_draw' ? i >= j : s.v === 'draw_away' ? j >= i : i !== j),
  tot: (s, i, j) => (s.over ? i + j > s.line : i + j < s.line),
  btts: (s, i, j) => (i > 0 && j > 0) === s.v,
  tt: (s, i, j) => { const g = s.team === 'home' ? i : j; return s.over ? g > s.line : g < s.line; },
  exact: (s, i, j) => i === s.h && j === s.a,
  margin: (s, i, j) => (s.team === 'home' ? i - j : j - i) >= s.n,
  wtn: (s, i, j) => (s.team === 'home' ? i > j && j === 0 : j > i && i === 0),
};
function matchProb(xg, sels) {
  const g = poissonGrid(xg.h, xg.a); let p = 0;
  for (let i = 0; i < g.length; i++) for (let j = 0; j < g.length; j++) if (sels.every(s => SEL_TEST[s.t](s, i, j))) p += g[i][j];
  return p;
}
const getSlip = () => LS.get('slip', []);
const saveSlip = (x) => { LS.set('slip', x); drawSlipBar(); };
function slipProb(slip) {
  const byMatch = {};
  for (const s of slip) (byMatch[s.mid] = byMatch[s.mid] || { xg: s.xg, m: [], p: [] })[s.t === 'player' ? 'p' : 'm'].push(s);
  let p = 1;
  for (const k of Object.keys(byMatch)) { const b = byMatch[k]; p *= (b.m.length ? matchProb(b.xg, b.m) : 1) * b.p.reduce((a, s) => a * s.prob, 1); }
  return p;
}
function wxOdd(t, s) { // cote Winamax connue pour cette sélection, sinon null
  const mk = (matchData.markets || []);
  const find = (market, pred) => { for (const m of mk) if (m.market === market) for (const o of m.outcomes) if (pred(o, m)) { const b = o.books.find(b => b.key === 'winamax_fr'); return b ? b.price : null; } return null; };
  if (t === 'res') return find('h2h', o => o.side === s.v);
  if (t === 'dc') return find('double_chance', o => o.side === s.v);
  if (t === 'tot') return find('totals', o => o.point === s.line && o.side === (s.over ? 'over' : 'under'));
  if (t === 'btts') return find('btts', o => o.side === (s.v ? 'yes' : 'no'));
  return null;
}
function playerList(team) {
  const d = matchData, f = d.fixture;
  const tid = String(f[team].id);
  const pl = (d.players && d.players[tid]) || [];
  const xiSrc = (d.lineups && d.lineups.available ? d.lineups.teams : (d.probable && d.probable.teams) || []).find(t => t && String(t.teamId) === tid);
  const xi = new Set(((xiSrc && xiSrc.startXI) || []).map(p => p.name));
  const out = new Set((d.injuries || []).filter(x => String(x.teamId) === tid && x.status !== 'Incertain').map(x => x.player));
  const G = pl.reduce((a, p) => a + (p.g || 0), 0) || 1, A = pl.reduce((a, p) => a + (p.a || 0), 0) || 1;
  const lam = team === 'home' ? d.prediction.xgHome : d.prediction.xgAway;
  return pl.filter(p => !out.has(p.name) && ((p.g || 0) + (p.a || 0)) > 0).map(p => {
    const play = xi.size ? (xi.has(p.name) ? 0.9 : 0.3) : 0.75; // titulaire / remplaçant / compo inconnue
    const sg = (p.g || 0) / G, sa = (p.a || 0) / A * 0.75;
    return { ...p, starter: xi.size ? xi.has(p.name) : null, goal: 1 - Math.exp(-lam * sg * play), assist: 1 - Math.exp(-lam * sa * play), dec: 1 - Math.exp(-lam * (sg + sa) * play) };
  }).sort((a, b) => b.dec - a.dec).slice(0, 12);
}

function tabSimuler() {
  const d = matchData, f = d.fixture, p = d.prediction;
  if (f.status !== 'NS') return '<div class="card"><p>Le simulateur est disponible avant le coup d\'envoi.</p></div>';
  if (!p) return '<div class="card"><p>Simulation indisponible : pas de calcul possible pour ce match.</p></div>';
  const H = f.home.name, A = f.away.name;
  const xg = { h: p.xgHome, a: p.xgAway };
  const btn = (t, s, label) => { const pr = t === 'player' ? s.prob : matchProb(xg, [{ t, ...s }]); const o = t === 'player' ? null : wxOdd(t, s);
    const key = JSON.stringify({ t, ...s }); const on = getSlip().some(x => x.mid === f.id && x.key === key);
    return `<button class="selb ${on ? 'on' : ''}" data-sel='${esc(JSON.stringify({ t, s, label, prob: pr, odds: o, key }))}'><span>${esc(label)}</span><b>${pct(pr)}</b>${o ? `<small>${odd(o)}</small>` : ''}</button>`; };
  const sec = (title, inner, open) => `<details class="card simsec" ${open ? 'open' : ''}><summary><h3>${title}</h3></summary><div class="selgrid">${inner}</div></details>`;
  let h = `<div class="simhead">Touche tes sélections : le ticket en bas calcule ta probabilité de réussite.${p.source === 'market' ? ' <b>Probabilités tirées des cotes</b> pour ce match.' : ''}</div>`;
  h += sec('Résultat', btn('res', { v: 'home' }, `${H} gagne`) + btn('res', { v: 'draw' }, 'Match nul') + btn('res', { v: 'away' }, `${A} gagne`), true);
  h += sec('Double chance', btn('dc', { v: 'home_draw' }, `${H} ou nul`) + btn('dc', { v: 'draw_away' }, `${A} ou nul`) + btn('dc', { v: 'home_away' }, `${H} ou ${A}`), true);
  h += sec('Nombre de buts', [0.5, 1.5, 2.5, 3.5, 4.5].map(l => btn('tot', { over: true, line: l }, `Plus de ${String(l).replace('.', ',')}`) + btn('tot', { over: false, line: l }, `Moins de ${String(l).replace('.', ',')}`)).join(''), true);
  h += sec('Les deux équipes marquent', btn('btts', { v: true }, 'Oui') + btn('btts', { v: false }, 'Non'));
  h += sec('Buts par équipe', ['home', 'away'].map(k => [0.5, 1.5, 2.5].map(l => btn('tt', { team: k, over: true, line: l }, `${k === 'home' ? H : A} : plus de ${String(l).replace('.', ',')}`)).join('')).join('') + btn('tt', { team: 'home', over: false, line: 0.5 }, `${H} ne marque pas`) + btn('tt', { team: 'away', over: false, line: 0.5 }, `${A} ne marque pas`));
  h += sec('Écart et clean sheet', btn('margin', { team: 'home', n: 2 }, `${H} gagne par 2 buts ou +`) + btn('margin', { team: 'away', n: 2 }, `${A} gagne par 2 buts ou +`) + btn('wtn', { team: 'home' }, `${H} gagne sans encaisser`) + btn('wtn', { team: 'away' }, `${A} gagne sans encaisser`));
  const scores = []; for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) scores.push([i, j]);
  h += sec('Score exact', scores.map(([i, j]) => btn('exact', { h: i, a: j }, `${i}-${j}`)).join(''));
  for (const k of ['home', 'away']) {
    const pl = playerList(k);
    const name = k === 'home' ? H : A;
    h += sec(`Joueurs · ${esc(name)}`, pl.length ? pl.map(x => `<div class="plrow"><div class="pln">${esc(x.name)}${x.starter === false ? ' <small class="muted">(remplaçant)</small>' : ''}<div class="muted small">${x.g ?? 0} but${(x.g || 0) > 1 ? 's' : ''} · ${x.a ?? 0} passe${(x.a || 0) > 1 ? 's' : ''} cette saison</div></div>
      <div class="plb">${btn('player', { role: 'goal', name: x.name, prob: x.goal }, 'Buteur')}${btn('player', { role: 'assist', name: x.name, prob: x.assist }, 'Passeur')}${btn('player', { role: 'dec', name: x.name, prob: x.dec }, 'Décisif')}</div></div>`).join('')
      : '<p class="muted">Statistiques des joueurs indisponibles pour cette équipe.</p>');
  }
  h += '<p class="foot">Paris joueurs : estimation à partir des buts et passes du joueur cette saison et des buts attendus de son équipe. Mi-temps, corners et cartons : non calculables avec les données gratuites.</p>';
  return h;
}
function bindSimuler() {
  const f = matchData.fixture, p = matchData.prediction;
  $('#tabc').querySelectorAll('[data-sel]').forEach(b => b.onclick = () => {
    const x = JSON.parse(b.dataset.sel);
    let slip = getSlip();
    const i = slip.findIndex(s => s.mid === f.id && s.key === x.key);
    if (i >= 0) slip.splice(i, 1);
    else {
      const label = x.t === 'player' ? `${x.s.name} ${({ goal: 'buteur', assist: 'passeur décisif', dec: 'décisif (but ou passe)' })[x.s.role]}` : x.label;
      slip.push({ mid: f.id, match: `${f.home.name} – ${f.away.name}`, date: f.date, xg: { h: p.xgHome, a: p.xgAway }, t: x.t, ...x.s, label, prob: x.prob, odds: x.odds, key: x.key });
    }
    saveSlip(slip); b.classList.toggle('on', i < 0);
  });
}

function drawSlipBar() {
  let bar = $('#slipbar');
  const slip = getSlip();
  if (!slip.length) { if (bar) bar.remove(); return; }
  if (!bar) { bar = document.createElement('button'); bar.id = 'slipbar'; document.body.appendChild(bar); bar.onclick = openSlip; }
  bar.innerHTML = `🎟️ Mon combiné · ${slip.length} sélection${slip.length > 1 ? 's' : ''} <b>${pct(slipProb(slip))}</b>`;
}
function openSlip() {
  const sh = $('#sheet');
  let rendering = false;
  const render = () => { rendering = true; try { renderInner(); } finally { rendering = false; } };
  const renderInner = () => {
    const slip = getSlip();
    if (!slip.length) { sh.hidden = true; sh.innerHTML = ''; drawSlipBar(); return; }
    const p = slipProb(slip);
    const allOdds = slip.every(s => s.odds > 1);
    const tot = allOdds ? slip.reduce((a, s) => a * s.odds, 1) : null;
    const ev = tot ? p * tot - 1 : null;
    const v = p < 1e-6 ? ['bad', '⛔ Sélections incompatibles'] : p >= 0.6 ? ['ok', '✅ Pari solide'] : p >= 0.4 ? ['mid', '👍 Jouable'] : p >= 0.2 ? ['warn', '⚠️ Risqué'] : ['bad', '🎲 Très risqué'];
    const same = new Set(slip.map(s => s.mid)).size < slip.length;
    sh.innerHTML = `<div class="panel"><div class="row between"><h3 style="margin:0">🎟️ Mon combiné</h3><button class="icon-btn" id="closeS">✕</button></div>
      ${slip.map((s, i) => `<div class="slrow"><div class="grow"><div class="muted small">${esc(s.match)}</div><b>${esc(s.label)}</b><div class="muted small">seul : ${pct(s.prob)}</div></div>
        <input class="slodd" data-i="${i}" inputmode="decimal" placeholder="cote" value="${s.odds ? String(s.odds).replace('.', ',') : ''}"><button class="icon-btn" data-rm="${i}">✕</button></div>`).join('')}
      <div class="slres ${v[0]}"><div class="slp">${pct(p, 1)}</div><div>de chances de réussite selon mon modèle</div><div class="slv">${v[1]}</div></div>
      ${tot ? `<div class="kv"><span>Cote totale</span><b>${odd(tot)}</b></div><div class="kv"><span>Cote « juste » selon le modèle</span><b>${p > 1e-6 ? odd(1 / p) : '–'}</b></div>
        <div class="kv"><span>Verdict sur la cote</span><b class="${ev > 0.05 ? 'pos' : ev < -0.1 ? 'neg' : ''}">${p < 1e-6 ? 'impossible' : ev > 0.05 ? 'intéressante (+' + Math.round(ev * 100) + ' %)' : ev < -0.1 ? 'trop basse (' + Math.round(ev * 100) + ' %)' : 'correcte'}</b></div>`
        : '<p class="muted small">Entre les cotes Winamax de chaque sélection pour savoir si le combiné vaut le coup.</p>'}
      ${same ? '<p class="muted small">Plusieurs sélections sur le même match : leurs liens sont pris en compte (ex. « gagne » + « plus de 1,5 »), sauf pour les paris joueurs, comptés à part.</p>' : ''}
      <div class="row"><button class="btn danger grow" id="clr">Vider</button><button class="btn primary grow" id="tojournal" ${tot ? '' : 'disabled style="opacity:.5"'}>＋ Mon journal</button></div></div>`;
    sh.hidden = false;
    $('#closeS').onclick = () => { sh.hidden = true; sh.innerHTML = ''; };
    sh.onclick = (e) => { if (e.target === sh) { sh.hidden = true; sh.innerHTML = ''; } };
    sh.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const x = getSlip(); x.splice(+b.dataset.rm, 1); saveSlip(x); render(); if (state.matchTab === 'simuler' && matchData) drawTab(); });
    sh.querySelectorAll('.slodd').forEach(inp => inp.onchange = () => { if (rendering) return; const x = getSlip(); const v = parseFloat(inp.value.replace(',', '.')); if (!x[+inp.dataset.i]) return; x[+inp.dataset.i].odds = v > 1 ? v : null; saveSlip(x); setTimeout(render, 0); });
    $('#clr').onclick = () => { if (confirm('Vider le combiné ?')) { saveSlip([]); render(); if (state.matchTab === 'simuler' && matchData) drawTab(); } };
    $('#tojournal').onclick = () => { if (!tot) return; sh.hidden = true;
      openBetSheet({ match: [...new Set(slip.map(s => s.match))].join(' + '), market: slip.length > 1 ? `Combiné (${slip.length})` : 'Simple', selection: slip.map(s => s.label).join(' + '), odds: +tot.toFixed(2), bookmaker: 'Winamax', modelProb: p }); };
  };
  render();
}

// ---------- Démarrage ----------
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
if ('serviceWorker' in navigator) {
  // Quand une nouvelle version est installée, on recharge une fois pour l'afficher tout de suite
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
}
loadPrefs(); route(); drawSlipBar();
