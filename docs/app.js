'use strict';
/* PronoFoot — interface (JS natif, sans dépendance) */

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'Europe/Paris';
const fmtTime = (d) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const fmtDay = (d) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d));
const fmtShort = (d) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(d));
const fmtDT = (d) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
const pct = (x, d = 0) => (x == null ? 'indisponible' : (x * 100).toFixed(d).replace('.', ',') + ' %');
const odd = (x) => (x == null ? '–' : x.toFixed(2).replace('.', ','));
const eur = (x) => (x == null ? '–' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(x));
const NA = '<span class="muted">indisponible</span>';
const LIVE = ['LIVE', 'HT'];
const DONE = ['FT', 'AET', 'PEN'];

let prefs = { favTeams: [], favMatches: [], alerts: {}, monthlyLimit: 0, autoAlertFavTeams: true };
const state = { day: 'all', league: 'all', q: '', winamaxOnly: true, matchTab: 'resume', formN: 5 };
try { Object.assign(state, JSON.parse(localStorage.getItem('pf-ui') || '{}')); } catch {}
const saveUi = () => { try { localStorage.setItem('pf-ui', JSON.stringify({ league: state.league, winamaxOnly: state.winamaxOnly, formN: state.formN })); } catch {} };

let timers = [];
const clearTimers = () => { timers.forEach(t => clearInterval(t)); timers = []; };

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

const LS = {
  get(k, d) { try { const v = localStorage.getItem('pf-' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('pf-' + k, JSON.stringify(v)); } catch { toast('Stockage local indisponible'); } },
};
async function getData(path, force) {
  const r = await fetch('data/' + path + (force ? '?t=' + Date.now() : ''), { cache: force ? 'no-store' : 'no-cache' });
  if (r.status === 404) throw new Error('Données indisponibles (pas encore générées par la mise à jour automatique)');
  if (!r.ok) throw new Error('Données indisponibles (erreur ' + r.status + ')');
  return r.json();
}
async function loadPrefs() { prefs = { ...prefs, ...LS.get('prefs', {}) }; }
async function savePrefs(patch) { Object.assign(prefs, patch); LS.set('prefs', prefs); }

// Journal des paris (stocké sur cet appareil)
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

function setHeader(title, back) {
  $('#title').textContent = title;
  $('#back').hidden = !back;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === currentTab()));
}
const currentTab = () => { const h = location.hash; if (h.startsWith('#/bets')) return 'bets'; if (h.startsWith('#/history')) return 'history'; if (h.startsWith('#/settings')) return 'settings'; return 'home'; };
$('#back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
$('#refresh').onclick = () => route(true);

// ---------- Routeur ----------
async function route(force) {
  clearTimers();
  const h = location.hash || '#/';
  const m = h.match(/^#\/match\/(\d+)/);
  try {
    if (m) await renderMatch(+m[1]);
    else if (h.startsWith('#/bets')) await renderBets();
    else if (h.startsWith('#/history')) await renderHistory();
    else if (h.startsWith('#/settings')) await renderSettings();
    else await renderHome(force);
  } catch (e) {
    view.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
  }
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
}

function drawHome() {
  const d = homeData;
  const today = dayKey(Date.now());
  const days = [...new Set(d.matches.map(m => dayKey(m.date)))].filter(k => k >= today).sort();
  const isFav = (m) => prefs.favMatches.includes(m.id) || prefs.favTeams.includes(m.home.id) || prefs.favTeams.includes(m.away.id);
  const anyWx = d.matches.some(m => m.hasWinamax); // sans cotes, on montre tous les matchs
  const q = state.q.trim().toLowerCase();
  let list = d.matches.filter(m => {
    if (state.winamaxOnly && anyWx && !m.hasWinamax && !LIVE.includes(m.status)) return false;
    if (state.league !== 'all' && m.leagueKey !== state.league) return false;
    if (state.day === 'fav') return isFav(m);
    if (state.day !== 'all' && dayKey(m.date) !== state.day) return false;
    if (state.day === 'all' && dayKey(m.date) < today) return false;
    return true;
  });
  if (q) list = list.filter(m => (m.home.name + ' ' + m.away.name + ' ' + m.leagueName).toLowerCase().includes(q));

  const dayLabel = (k) => (k === today ? "Aujourd'hui" : k === dayKey(Date.now() + 864e5) ? 'Demain' : new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'short', day: 'numeric' }).format(new Date(k + 'T12:00:00Z')));
  let html = '';
  for (const e of d.errors || []) html += `<div class="notice bad">${esc(e)}</div>`;
  html += `<input class="search" type="search" placeholder="Rechercher une équipe…" value="${esc(state.q)}" id="q">`;
  html += `<div class="chips">${[['all', 'À venir'], ['fav', '★ Favoris'], ...days.map(k => [k, dayLabel(k)])].map(([k, l]) => `<button class="chip ${state.day === k ? 'on' : ''}" data-day="${k}">${esc(l)}</button>`).join('')}</div>`;
  if (d.leagues.length > 1) html += `<div class="chips">${[['all', 'Toutes'], ...d.leagues.map(l => [l.key, l.name])].map(([k, l]) => `<button class="chip ${state.league === k ? 'on' : ''}" data-league="${k}">${esc(l)}</button>`).join('')}</div>`;
  html += `<div class="chips"><button class="chip ${state.winamaxOnly ? 'on' : ''}" id="wx">Cotés sur Winamax</button><span class="muted small" style="align-self:center">${d.updatedAt ? 'Mis à jour : ' + fmtDT(d.updatedAt) : ''}</span></div>`;

  if (!list.length) html += `<div class="empty">Aucun match${state.winamaxOnly ? ' coté sur Winamax' : ''} pour ce filtre.</div>`;
  let lastDay = '';
  for (const m of list) {
    const dk = dayKey(m.date);
    if (dk !== lastDay) { html += `<div class="day">${esc(fmtDay(m.date))}</div>`; lastDay = dk; }
    html += matchCard(m, isFav(m));
  }
  view.innerHTML = html;
  $('#q').oninput = (e) => { state.q = e.target.value; clearTimeout(drawHome._t); drawHome._t = setTimeout(() => { drawHome(); const i = $('#q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  view.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { state.day = b.dataset.day; drawHome(); });
  view.querySelectorAll('[data-league]').forEach(b => b.onclick = () => { state.league = b.dataset.league; saveUi(); drawHome(); });
  $('#wx').onclick = () => { state.winamaxOnly = !state.winamaxOnly; saveUi(); drawHome(); };
  view.querySelectorAll('.star[data-fav]').forEach(b => b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const id = +b.dataset.fav;
    const fm = prefs.favMatches.includes(id) ? prefs.favMatches.filter(x => x !== id) : [...prefs.favMatches, id];
    savePrefs({ favMatches: fm }).then(drawHome);
  });
}

function matchCard(m, fav) {
  const live = LIVE.includes(m.status), done = DONE.includes(m.status);
  const time = live ? `<span class="live">● En cours</span>` : done ? 'Terminé' : m.status === 'PST' ? 'Reporté' : fmtTime(m.date);
  const o = m.odds;
  const cell = (x, l) => `<div class="odd"><small>${l}</small><b class="num">${x && x.winamax ? odd(x.winamax) : '–'}</b><small>${x && x.market != null ? pct(x.market) : ''}</small></div>`;
  const href = m.id ? `#/match/${m.id}` : '#/';
  const sc = (side) => (live || done) && m.goals ? `<span class="sc num">${m.goals[side] ?? ''}</span>` : '';
  return `<a class="match" href="${href}">
    <div class="meta"><span>${time} · ${esc(m.leagueName)}${m.round ? ' · ' + esc(m.round.replace('Journée ', 'J')) : ''}</span>
    ${m.id ? `<button class="star ${fav ? 'on' : ''}" data-fav="${m.id}" aria-label="Favori">★</button>` : ''}</div>
    <div class="team">${m.home.logo ? `<img src="${esc(m.home.logo)}" alt="" loading="lazy">` : ''}<span>${esc(m.home.name)}</span><span class="muted small">dom.</span>${sc('home')}</div>
    <div class="team">${m.away.logo ? `<img src="${esc(m.away.logo)}" alt="" loading="lazy">` : ''}<span>${esc(m.away.name)}</span><span class="muted small">ext.</span>${sc('away')}</div>
    ${o ? `<div class="odds3">${cell(o.home, '1')}${cell(o.draw, 'N')}${cell(o.away, '2')}</div><div class="muted small" style="margin-top:4px">Cotes Winamax · % = marché sans marge (moyenne bookmakers)</div>` : '<div class="muted small" style="margin-top:6px">Cotes indisponibles</div>'}
  </a>`;
}

// ---------- Fiche match ----------
let matchData = null;
async function renderMatch(id) {
  setHeader('Match', true);
  view.innerHTML = '<div class="skeleton" style="height:140px"></div>' + '<div class="skeleton"></div>'.repeat(3);
  $('#refresh').classList.add('spin');
  matchData = await getData(`match/${id}.json`, true);
  drawMatch();
}

const TABS = [['resume', 'Résumé'], ['cotes', 'Cotes & prédictions'], ['compos', 'Compos'], ['absents', 'Absents'], ['forme', 'Forme'], ['h2h', 'Face-à-face'], ['classement', 'Classement']];

function drawMatch() {
  clearTimers();
  const d = matchData, f = d.fixture;
  setHeader(`${f.home.name} – ${f.away.name}`, true);
  const live = LIVE.includes(f.status), done = DONE.includes(f.status);
  const favT = (t) => prefs.favTeams.includes(t.id);
  let html = `<div class="card hero">
    <div class="muted small">${esc(f.leagueName)} · ${esc(f.round || '')}</div>
    <div class="teams" style="margin-top:10px">
      <div><img src="${esc(f.home.logo)}" alt=""><div class="tn">${esc(f.home.name)}</div><button class="star ${favT(f.home) ? 'on' : ''}" data-team="${f.home.id}" data-name="${esc(f.home.name)}">★</button></div>
      <div>${live || done ? `<div class="score num">${f.goals.home ?? ''} – ${f.goals.away ?? ''}</div><div class="${live ? 'live' : 'muted'} small">${live ? '● En cours' : DONE.includes(f.status) ? 'Terminé' : esc(f.status)}</div>` : `<div class="score">${fmtTime(f.date)}</div><div class="muted small">${esc(fmtDay(f.date))}</div>`}</div>
      <div><img src="${esc(f.away.logo)}" alt=""><div class="tn">${esc(f.away.name)}</div><button class="star ${favT(f.away) ? 'on' : ''}" data-team="${f.away.id}" data-name="${esc(f.away.name)}">★</button></div>
    </div>
    <div class="muted small" style="margin-top:8px">${[f.venue ? '🏟 ' + esc(f.venue) : '', f.referee ? 'Arbitre : ' + esc(f.referee) : ''].filter(Boolean).join(' · ')}</div>
  </div>`;
  html += `<div class="tabbar">${TABS.map(([k, l]) => `<button class="chip ${state.matchTab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div id="tabc"></div>`;
  view.innerHTML = html;
  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.matchTab = b.dataset.tab; view.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b)); drawTab(); });
  view.querySelectorAll('[data-team]').forEach(b => b.onclick = () => {
    const id = +b.dataset.team;
    const on = prefs.favTeams.includes(id);
    const names = { ...(prefs.favTeamNames || {}) };
    if (on) delete names[id]; else names[id] = b.dataset.name;
    savePrefs({ favTeams: on ? prefs.favTeams.filter(x => x !== id) : [...prefs.favTeams, id], favTeamNames: names }).then(() => b.classList.toggle('on', !on));
    toast(on ? 'Équipe retirée des favoris' : 'Équipe ajoutée aux favoris (alertes compos auto)');
  });
  drawTab();
}

function drawTab() {
  clearTimers();
  const c = $('#tabc');
  const t = state.matchTab;
  const fn = { resume: tabResume, cotes: tabOdds, compos: tabLineups, absents: tabInjuries, forme: tabForm, h2h: tabH2H, classement: tabTable }[t] || tabResume;
  c.innerHTML = fn();
  c.querySelectorAll('[data-addbet]').forEach(b => b.onclick = () => openBetSheet(JSON.parse(b.dataset.addbet)));
  if (t === 'compos') bindLineups();
  if (t === 'forme') c.querySelectorAll('[data-formn]').forEach(b => b.onclick = () => { state.formN = +b.dataset.formn; saveUi(); drawTab(); });
}

function errNote(k) { const e = matchData.errors && matchData.errors[k]; return e ? `<div class="notice bad small">${esc(e)}</div>` : ''; }

function predCard() {
  const p = matchData.prediction, f = matchData.fixture;
  if (!p) return `<div class="card"><h3>Mon modèle</h3><p>Prédiction indisponible${matchData.errors.model ? ' : ' + esc(matchData.errors.model) : ''}.</p></div>`;
  const h2h = (matchData.markets || []).find(m => m.market === 'h2h');
  const mk = (s) => { const o = h2h && h2h.outcomes.find(x => x.side === s); return o ? o.marketAvg : null; };
  const cell = (l, x, mkt) => `<div><small class="muted">${l}</small><b class="num">${pct(x)}</b><small class="muted">Marché ${mkt == null ? 'indisp.' : pct(mkt)}</small></div>`;
  return `<div class="card"><div class="row between"><h3 style="margin:0">Mon modèle (Poisson)</h3><span class="badge ${p.reliability}">Fiabilité ${p.reliability}</span></div>
    <p class="muted small" style="margin:4px 0 10px">${esc(p.reliabilityReason)}</p>
    <div class="prob3">${cell('1 · ' + esc(f.home.name), p.home, mk('home'))}${cell('N', p.draw, mk('draw'))}${cell('2 · ' + esc(f.away.name), p.away, mk('away'))}</div>
    <div class="bar"><i style="width:${p.home * 100}%;background:var(--accent)"></i><i style="width:${p.draw * 100}%;background:var(--draw)"></i><i style="width:${p.away * 100}%;background:var(--blue)"></i></div>
    <div class="stats"><div><b class="num">${p.xgHome.toFixed(2).replace('.', ',')} – ${p.xgAway.toFixed(2).replace('.', ',')}</b><small>Buts attendus</small></div><div><b class="num">${pct(p.over25)}</b><small>+2,5 buts</small></div><div><b class="num">${pct(p.btts)}</b><small>Les 2 marquent</small></div></div>
    <p class="muted small" style="margin:8px 0 0">Scores les plus probables : ${p.topScores.map(s => `<b>${s.s}</b> ${pct(s.p)}`).join(' · ')}</p></div>`;
}

function tabResume() {
  const d = matchData;
  let h = '';
  h += `<div class="card"><h3>Analyse</h3>${d.analysis && d.analysis.length ? `<ul class="analysis">${d.analysis.map(l => `<li class="${l.type}">${esc(l.text)}</li>`).join('')}</ul>` : '<p>Analyse indisponible (données insuffisantes).</p>'}</div>`;
  h += predCard();
  const m = (d.markets || []).find(x => x.market === 'h2h');
  h += `<div class="card"><h3>1N2 — cotes</h3>${m ? marketBlock(m) : errNote('odds') || '<p>Cotes indisponibles.</p>'}</div>`;
  h += `<div class="card"><h3>Compositions & absents</h3><p>Indisponible dans la version gratuite. Les compos officielles sortent ≈ 1 h avant le coup d'envoi (vers <b>${fmtTime(d.fixture.ts - 3600e3)}</b>) : vérifie-les avant de parier.</p></div>`;
  return h;
}

function marketBlock(m) {
  const f = matchData.fixture;
  return m.outcomes.map(o => {
    const wx = o.books.find(b => b.key === 'winamax_fr');
    const edge = o.edge;
    const bet = { fixtureId: f.id, matchDate: f.date, match: `${f.home.name} – ${f.away.name}`, market: m.label + (m.desc ? ' ' + m.desc : ''), selection: o.label, odds: wx ? wx.price : o.best && o.best.price, bookmaker: wx ? 'Winamax' : o.best && o.best.name, modelProb: o.model };
    return `<div class="mk">
      <div class="top"><div class="lab">${esc(o.label)}</div>
        <div class="center"><div class="price num">${wx ? odd(wx.price) : '–'}</div><div class="wx">Winamax</div></div>
        <div class="center"><div class="price num" style="font-size:14px">${o.best ? odd(o.best.price) : '–'}</div><div class="wx">${o.best ? 'Meilleure · ' + esc(o.best.name) : ''}</div></div>
        <button class="btn small" data-addbet='${esc(JSON.stringify(bet))}' aria-label="Ajouter au journal">＋</button></div>
      <div class="preds"><span>Mon modèle : <b>${o.model == null ? 'indisponible' : pct(o.model, 1)}</b></span><span>Marché : <b>${o.marketAvg == null ? 'indisponible' : pct(o.marketAvg, 1)}</b></span>
        ${edge != null ? `<span>Écart : <b class="${edge > 0.02 ? 'pos' : edge < -0.02 ? 'neg' : ''}">${edge > 0 ? '+' : ''}${(edge * 100).toFixed(1).replace('.', ',')} pts</b></span>` : ''}
        ${o.ev != null ? `<span>Espérance (meilleure cote) : <b class="${o.ev > 0 ? 'pos' : 'neg'}">${o.ev > 0 ? '+' : ''}${(o.ev * 100).toFixed(1).replace('.', ',')} %</b></span>` : ''}</div>
      <details><summary>Détail par bookmaker</summary><table><tr><th>Bookmaker</th><th>Cote</th><th>Proba. sans marge</th><th>Marge</th></tr>
        ${o.books.map(b => `<tr><td>${esc(b.name)}</td><td class="num">${odd(b.price)}</td><td class="num">${b.fair == null ? 'indisp.' : pct(b.fair, 1)}</td><td class="num">${b.margin == null ? '–' : pct(b.margin, 1)}</td></tr>`).join('')}
        <tr><td><b>Moyenne marché</b></td><td></td><td class="num"><b>${o.marketAvg == null ? 'indisp.' : pct(o.marketAvg, 1)}</b></td><td></td></tr></table></details>
    </div>`;
  }).join('');
}

function tabOdds() {
  const d = matchData;
  let h = errNote('odds');
  if (d.oddsMeta && d.oddsMeta.cachedAt) h += `<p class="muted small">Cotes relevées : ${fmtDT(d.oddsMeta.cachedAt)}${d.oddsMeta.detailed ? '' : ' · les autres marchés seront ajoutés ≈ 24 h avant le match'}</p>`;
  if (!d.markets || !d.markets.length) return h + '<div class="card"><p>Cotes indisponibles pour ce match.</p></div>';
  h += '<p class="muted small">« Marché » = 1/cote corrigée de la marge de chaque bookmaker, puis moyenne. « Écart » = modèle − marché. Une espérance positive n\'est pas une garantie.</p>';
  for (const m of d.markets) h += `<div class="card"><h3>${esc(m.label)}${m.desc ? ' · ' + esc(m.desc) : ''}${m.line != null && !/spreads/.test(m.market) ? ' · ' + String(m.line).replace('.', ',') : ''}</h3>${marketBlock(m)}</div>`;
  return h;
}

function tabLineups() {
  const f = matchData.fixture;
  return `<div class="card center"><h3>Compositions</h3><p>Indisponible : les compositions ne sont pas fournies par les sources gratuites.</p>
    <div class="muted small">Publication officielle estimée vers ${fmtTime(f.ts - 3600e3)} (≈ 1 h avant le coup d'envoi)</div>
    <div class="countdown" id="cd">–</div></div>`;
}
function bindLineups() {
  const at = matchData.fixture.ts - 3600e3, cd = $('#cd');
  const tick = () => {
    const ms = at - Date.now(); if (!cd) return;
    if (ms <= 0) { cd.textContent = 'Publiées ou imminentes'; return; }
    const hh = Math.floor(ms / 3600e3), mm = Math.floor(ms % 3600e3 / 60e3), ss = Math.floor(ms % 60e3 / 1e3);
    cd.textContent = hh >= 24 ? Math.floor(hh / 24) + ' j ' + (hh % 24) + ' h' : `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  };
  tick(); timers.push(setInterval(tick, 1000));
}
function tabInjuries() {
  return '<div class="card"><h3>Blessés et suspendus</h3><p>Indisponible : non fournis par les sources gratuites.</p></div>';
}

function formCard(team, s, row) {
  if (!s) return `<div class="card"><b>${esc(team.name)}</b><p>Forme indisponible.</p></div>`;
  return `<div class="card"><div class="row"><img class="logo" src="${esc(team.logo)}" alt=""><b class="grow">${esc(team.name)}</b><div class="form">${s.list.slice(0, 5).map(m => `<i class="${m.res}">${m.res}</i>`).join('')}</div></div>
    <div class="stats"><div><b class="num">${s.V}-${s.N}-${s.D}</b><small>V-N-D (${s.n} m.)</small></div><div><b class="num">${s.gf} / ${s.ga}</b><small>Buts pour / contre</small></div><div><b class="num">${s.n ? (s.gf / s.n).toFixed(1).replace('.', ',') : '–'} / ${s.n ? (s.ga / s.n).toFixed(1).replace('.', ',') : '–'}</b><small>Moy. par match</small></div>
    <div><b class="num">${s.cleanSheets}</b><small>Clean sheets</small></div><div><b class="num">${s.over25}/${s.n}</b><small>+2,5 buts</small></div><div><b class="num">${s.btts}/${s.n}</b><small>Les 2 marquent</small></div></div>
    <p class="small" style="margin:8px 0 2px">Sur ces ${s.n} matchs — à domicile : <b>${s.atHome.V}V ${s.atHome.N}N ${s.atHome.D}D</b> (${s.atHome.gf}-${s.atHome.ga}) · à l'extérieur : <b>${s.away.V}V ${s.away.N}N ${s.away.D}D</b> (${s.away.gf}-${s.away.ga})</p>
    ${row && row.home && row.away ? `<p class="small muted" style="margin:2px 0">Saison (championnat) — dom. ${row.home.win}V ${row.home.draw}N ${row.home.lose}D (${row.home.goals.for}-${row.home.goals.against}) · ext. ${row.away.win}V ${row.away.draw}N ${row.away.lose}D (${row.away.goals.for}-${row.away.goals.against})</p>` : ''}
    <details><summary>Détail des matchs</summary><div class="list-m">${s.list.map(m => `<div class="r"><span class="muted small">${fmtShort(m.date)}</span><span class="grow">${m.home ? 'vs' : '@'} ${esc(m.opp.name)}</span><span class="num">${m.gf}-${m.ga}</span><span class="form"><i class="${m.res}">${m.res}</i></span></div>`).join('')}</div></details></div>`;
}

function tabForm() {
  const d = matchData, f = d.fixture, n = state.formN;
  return `<div class="chips"><button class="chip ${n === 5 ? 'on' : ''}" data-formn="5">5 derniers</button><button class="chip ${n === 10 ? 'on' : ''}" data-formn="10">10 derniers</button></div>
    ${errNote('formHome')}${errNote('formAway')}
    ${formCard(f.home, d.form['home' + n], d.rows.home)}${formCard(f.away, d.form['away' + n], d.rows.away)}
    <p class="muted small">Matchs de championnat de la saison (source football-data.org).</p>`;
}

function tabH2H() {
  const d = matchData, f = d.fixture;
  if (!d.h2h) return errNote('h2h') + '<div class="card"><p>Confrontations directes : indisponible.</p></div>';
  if (!d.h2h.length) return '<div class="card"><p>Aucune confrontation directe trouvée.</p></div>';
  let w = 0, dr = 0, l = 0, gH = 0, gA = 0;
  for (const m of d.h2h) {
    const hg = m.home.id === f.home.id ? m.goals.home : m.goals.away, ag = m.home.id === f.home.id ? m.goals.away : m.goals.home;
    gH += hg; gA += ag; if (hg > ag) w++; else if (hg === ag) dr++; else l++;
  }
  return `<div class="card"><h3>${d.h2h.length} derniers face-à-face</h3>
    <div class="prob3"><div><b>${w}</b><small class="muted">${esc(f.home.name)}</small></div><div><b>${dr}</b><small class="muted">Nuls</small></div><div><b>${l}</b><small class="muted">${esc(f.away.name)}</small></div></div>
    <p class="small muted">Buts : ${gH} – ${gA}</p>
    <div class="list-m">${d.h2h.map(m => `<div class="r"><span class="muted small">${fmtShort(m.date)}</span><span class="grow">${esc(m.home.name)} – ${esc(m.away.name)}</span><b class="num">${m.goals.home}-${m.goals.away}</b></div>`).join('')}</div></div>`;
}

function tabTable() {
  const d = matchData, f = d.fixture;
  if (!d.standings) return errNote('standings') + '<div class="card"><p>Classement indisponible.</p></div>';
  return `<div class="card tscroll"><table><tr><th>#</th><th class="l">Équipe</th><th>J</th><th>Pts</th><th>Diff</th><th>BP</th><th>BC</th><th>Forme</th></tr>
    ${d.standings.map(r => `<tr class="${r.team.id === f.home.id || r.team.id === f.away.id ? 'hl' : ''}"><td>${r.rank}</td><td class="l"><span class="row"><img class="logo" style="width:16px;height:16px" src="${esc(r.team.logo)}" alt="" loading="lazy">${esc(r.team.name)}</span></td><td>${r.all.played}</td><td><b>${r.points}</b></td><td>${r.goalsDiff > 0 ? '+' : ''}${r.goalsDiff}</td><td>${r.all.goals.for}</td><td>${r.all.goals.against}</td><td class="small">${esc((r.form || '').split('').map(c => ({ W: 'V', D: 'N', L: 'D' }[c] || c)).join(''))}</td></tr>`).join('')}
  </table><p class="muted small">Forme : V = victoire, N = nul, D = défaite (5 derniers matchs de championnat).</p></div>`;
}

// ---------- Journal des paris ----------
function openBetSheet(pre = {}) {
  const s = $('#sheet');
  s.innerHTML = `<div class="panel"><div class="row between"><h3 style="margin:0">Ajouter un pari</h3><button class="icon-btn" id="closeS">✕</button></div>
    <form id="betForm">
      <label class="f">Match</label><input name="match" value="${esc(pre.match || '')}" placeholder="Équipe A – Équipe B">
      <label class="f">Marché</label><input name="market" value="${esc(pre.market || '')}" placeholder="1N2, +2,5 buts…">
      <label class="f">Sélection *</label><input name="selection" required value="${esc(pre.selection || '')}">
      <div class="row"><div class="grow"><label class="f">Cote *</label><input name="odds" inputmode="decimal" required value="${pre.odds ? String(pre.odds).replace('.', ',') : ''}"></div>
      <div class="grow"><label class="f">Mise (€) *</label><input name="stake" inputmode="decimal" required></div></div>
      <label class="f">Bookmaker</label><select name="bookmaker">${['Winamax', 'Unibet', 'Betclic', 'PMU', 'NetBet', 'Autre'].map(b => `<option ${b === pre.bookmaker ? 'selected' : ''}>${b}</option>`).join('')}</select>
      <label class="f">Note</label><input name="note">
      <p id="limitWarn" class="small"></p>
      <button class="btn primary block" type="submit" style="margin-top:10px">Enregistrer</button></form></div>`;
  s.hidden = false;
  const close = () => { s.hidden = true; s.innerHTML = ''; };
  $('#closeS').onclick = close;
  s.onclick = (e) => { if (e.target === s) close(); };
  const form = $('#betForm');
  const warn = async () => {
    try {
      const sum = betsSummary();
      const stake = parseFloat(String(form.stake.value).replace(',', '.')) || 0;
      if (sum.limit) {
        const after = sum.monthStaked + stake;
        $('#limitWarn').innerHTML = after > sum.limit ? `<span class="neg">⚠ Cette mise dépasse ta limite mensuelle (${eur(after)} / ${eur(sum.limit)}).</span>` : `<span class="muted">Ce mois-ci après ce pari : ${eur(after)} / ${eur(sum.limit)}</span>`;
      }
    } catch {}
  };
  form.stake.oninput = () => { clearTimeout(warn._t); warn._t = setTimeout(warn, 300); };
  warn();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    try {
      const oddsV = parseFloat(fd.odds.replace(',', '.')), stake = parseFloat(fd.stake.replace(',', '.'));
      if (!(oddsV > 1) || !(stake > 0) || !fd.selection) throw new Error('Mise, cote (>1) et sélection obligatoires');
      saveBets([...getBets(), { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), placedAt: Date.now(), fixtureId: pre.fixtureId || null, matchDate: pre.matchDate || null,
        match: fd.match, market: fd.market, selection: fd.selection, odds: oddsV, stake, bookmaker: fd.bookmaker, status: 'pending', payout: null, note: fd.note || '', modelProb: pre.modelProb ?? null }]);
      const r = betsSummary();
      close();
      toast(r.alert === 'depasse' ? '⚠ Pari enregistré — limite mensuelle dépassée !' : r.alert === 'proche' ? 'Pari enregistré — plus de 80 % de ta limite mensuelle' : 'Pari enregistré', 4000);
      if (currentTab() === 'bets') renderBets();
    } catch (err) { toast(err.message); }
  };
}

const ST = { pending: 'En cours', won: 'Gagné', lost: 'Perdu', void: 'Remboursé', cashout: 'Cash-out' };
async function renderBets() {
  setHeader('Mes paris', false);
  const s = betsSummary();
  const t = s.totals;
  let h = '';
  if (s.alert === 'depasse') h += `<div class="notice bad">⚠ Limite mensuelle dépassée : ${eur(s.monthStaked)} misés pour une limite de ${eur(s.limit)}.</div>`;
  else if (s.alert === 'proche') h += `<div class="notice">Attention : ${Math.round(s.monthStaked / s.limit * 100)} % de ta limite mensuelle déjà engagés.</div>`;
  h += `<div class="kpis">
    <div class="kpi"><small>Misé ce mois</small><b class="num">${eur(s.monthStaked)}</b>${s.limit ? `<small>sur ${eur(s.limit)}</small><div class="progress"><i style="width:${Math.min(100, s.monthStaked / s.limit * 100)}%;background:${s.alert === 'depasse' ? 'var(--bad)' : s.alert ? 'var(--warn)' : 'var(--accent)'}"></i></div>` : '<small>Aucune limite (Réglages)</small>'}</div>
    <div class="kpi"><small>Gains / pertes total</small><b class="num ${t.pl > 0 ? 'pos' : t.pl < 0 ? 'neg' : ''}">${t.pl > 0 ? '+' : ''}${eur(t.pl)}</b><small>ROI ${t.roi == null ? '–' : pct(t.roi, 1)}</small></div>
    <div class="kpi"><small>Total misé</small><b class="num">${eur(t.staked)}</b><small>${s.bets.length} pari(s)</small></div>
    <div class="kpi"><small>Réussite</small><b class="num">${t.winRate == null ? '–' : pct(t.winRate)}</b><small>${t.won}/${t.settled} réglés</small></div></div>`;
  h += `<button class="btn primary block" id="addBet">＋ Ajouter un pari</button><div style="height:10px"></div>`;
  const months = Object.entries(s.months).sort((a, b) => b[0].localeCompare(a[0]));
  if (months.length) h += `<div class="card"><h3>Par mois</h3><table><tr><th class="l">Mois</th><th>Paris</th><th>Misé</th><th>Résultat</th></tr>${months.map(([k, v]) => `<tr><td class="l">${k}</td><td>${v.n}</td><td>${eur(v.staked)}</td><td class="${v.pl > 0 ? 'pos' : v.pl < 0 ? 'neg' : ''}">${v.pl > 0 ? '+' : ''}${eur(v.pl)}</td></tr>`).join('')}</table></div>`;
  if (!s.bets.length) h += '<div class="empty">Aucun pari enregistré. Ajoute-les depuis les cotes d\'une fiche match (bouton ＋).</div>';
  for (const b of s.bets) {
    const pl = b.status === 'won' ? b.stake * (b.odds - 1) : b.status === 'lost' ? -b.stake : b.status === 'cashout' ? (b.payout || 0) - b.stake : null;
    h += `<div class="bet"><div class="row between"><b class="grow">${esc(b.selection)}</b><span class="st-${b.status} small"><b>${ST[b.status]}</b></span></div>
      <div class="small muted">${esc(b.match)}${b.market ? ' · ' + esc(b.market) : ''}</div>
      <div class="row small" style="margin-top:4px"><span>Cote <b class="num">${odd(b.odds)}</b></span><span>Mise <b class="num">${eur(b.stake)}</b></span><span>${esc(b.bookmaker)}</span><span class="grow"></span>${pl != null ? `<b class="num ${pl > 0 ? 'pos' : pl < 0 ? 'neg' : ''}">${pl > 0 ? '+' : ''}${eur(pl)}</b>` : ''}</div>
      ${b.modelProb != null ? `<div class="small muted">Modèle au moment du pari : ${pct(b.modelProb, 1)} · placé le ${fmtDT(b.placedAt)}</div>` : `<div class="small muted">Placé le ${fmtDT(b.placedAt)}</div>`}
      <div class="st">${['won', 'lost', 'void', 'cashout', 'pending'].map(k => `<button class="btn small" data-bid="${b.id}" data-st="${k}" ${b.status === k ? 'disabled style="opacity:.5"' : ''}>${ST[k]}</button>`).join('')}<button class="btn small danger" data-del="${b.id}">Suppr.</button></div></div>`;
  }
  view.innerHTML = h;
  $('#addBet').onclick = () => openBetSheet();
  view.querySelectorAll('[data-st]').forEach(b => b.onclick = async () => {
    const body = { status: b.dataset.st };
    if (b.dataset.st === 'cashout') { const v = prompt('Montant récupéré (€) ?'); if (v == null) return; body.payout = parseFloat(v.replace(',', '.')) || 0; }
    saveBets(getBets().map(x => (x.id === b.dataset.bid ? { ...x, ...body } : x))); renderBets();
  });
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (confirm('Supprimer ce pari ?')) { saveBets(getBets().filter(x => x.id !== b.dataset.del)); renderBets(); } });
}

// ---------- Historique du modèle ----------
async function renderHistory() {
  setHeader('Historique du modèle', false);
  view.innerHTML = '<div class="skeleton"></div>'.repeat(3);
  const all = await getData('predictions.json', true);
  const list = Object.values(all).sort((a, b) => b.ts - a.ts).slice(0, 300);
  const s = predictionStats(all);
  let h = `<div class="kpis">
    <div class="kpi"><small>Matchs évalués</small><b>${s.n}</b></div>
    <div class="kpi"><small>Réussite 1N2 modèle</small><b class="num">${s.n ? pct(s.model.hit / s.n) : '–'}</b><small>${s.model.hit}/${s.n}</small></div>
    <div class="kpi"><small>Réussite 1N2 marché (favori)</small><b class="num">${s.market.n ? pct(s.market.hit / s.market.n) : '–'}</b><small>${s.market.hit}/${s.market.n}</small></div>
    <div class="kpi"><small>Score de Brier (↓ = mieux)</small><b class="num">${s.n ? s.model.brier.toFixed(3) : '–'}</b><small>marché ${s.market.n ? s.market.brier.toFixed(3) : '–'}</small></div>
    <div class="kpi"><small>+/- 2,5 buts</small><b class="num">${s.n ? pct(s.model.over25Hit / s.n) : '–'}</b></div>
    <div class="kpi"><small>Les 2 marquent</small><b class="num">${s.n ? pct(s.model.bttsHit / s.n) : '–'}</b></div></div>`;
  const rel = Object.entries(s.model.byRel || {});
  if (rel.length) h += `<div class="card"><h3>Réussite par fiabilité</h3>${rel.map(([k, v]) => `<div class="row between"><span class="badge ${k}">${k}</span><span class="num">${pct(v.hit / v.n)} (${v.hit}/${v.n})</span></div>`).join('')}</div>`;
  h += '<p class="muted small">Chaque prédiction est figée au coup d\'envoi (dernière version calculée avant). Pronostic modèle = issue la plus probable. Au moins 50 à 100 matchs sont nécessaires avant de tirer des conclusions.</p>';
  if (!list.length) h += '<div class="empty">Aucune prédiction enregistrée pour l\'instant. Elles sont créées automatiquement pour chaque match à venir.</div>';
  const lab = { home: '1', draw: 'N', away: '2' };
  for (const p of list) {
    const pick = ['home', 'draw', 'away'].reduce((a, k) => (p.model[k] > p.model[a] ? k : a), 'home');
    let res = '<span class="muted">à venir</span>';
    if (p.result && p.result.void) res = '<span class="muted">annulé/reporté</span>';
    else if (p.result) {
      const o = p.result.home > p.result.away ? 'home' : p.result.home === p.result.away ? 'draw' : 'away';
      res = `<b class="num">${p.result.home}-${p.result.away}</b> ${o === pick ? '<span class="pos">✓</span>' : '<span class="neg">✗</span>'}`;
    }
    h += `<a class="match" href="#/match/${p.id}"><div class="meta"><span>${fmtDT(p.ts)}</span><span class="badge ${p.reliability}">${p.reliability}</span></div>
      <div class="row"><span class="grow">${esc(p.home)} – ${esc(p.away)}</span>${res}</div>
      <div class="small muted">Modèle : 1 ${pct(p.model.home)} · N ${pct(p.model.draw)} · 2 ${pct(p.model.away)} → <b>${lab[pick]}</b>${p.market && p.market.home ? ` · Marché : ${pct(p.market.home.avg)} / ${pct(p.market.draw && p.market.draw.avg)} / ${pct(p.market.away && p.market.away.avg)}` : ' · Marché : indisponible'}</div></a>`;
  }
  view.innerHTML = h;
}

// ---------- Statistiques du modèle ----------
function predictionStats(all) {
  const done = Object.values(all).filter(p => p.result && !p.result.void && p.result.home != null);
  const argmax = (o) => ['home', 'draw', 'away'].reduce((a, k) => ((o[k] ?? -1) > (o[a] ?? -1) ? k : a), 'home');
  const outcome = (r) => (r.home > r.away ? 'home' : r.home === r.away ? 'draw' : 'away');
  const s = { n: done.length, model: { hit: 0, brier: 0, over25Hit: 0, bttsHit: 0, byRel: {} }, market: { n: 0, hit: 0, brier: 0 } };
  for (const p of done) {
    const o = outcome(p.result);
    if (argmax(p.model) === o) s.model.hit++;
    s.model.brier += ['home', 'draw', 'away'].reduce((a, k) => a + ((p.model[k] || 0) - (k === o ? 1 : 0)) ** 2, 0);
    if ((p.model.over25 >= 0.5) === (p.result.home + p.result.away > 2.5)) s.model.over25Hit++;
    if ((p.model.btts >= 0.5) === (p.result.home > 0 && p.result.away > 0)) s.model.bttsHit++;
    const rel = p.reliability || '?'; s.model.byRel[rel] = s.model.byRel[rel] || { n: 0, hit: 0 };
    s.model.byRel[rel].n++; if (argmax(p.model) === o) s.model.byRel[rel].hit++;
    if (p.market && p.market.home && p.market.home.avg != null) {
      const mp = { home: p.market.home.avg, draw: p.market.draw && p.market.draw.avg, away: p.market.away && p.market.away.avg };
      s.market.n++; if (argmax(mp) === o) s.market.hit++;
      s.market.brier += ['home', 'draw', 'away'].reduce((a, k) => a + ((mp[k] || 0) - (k === o ? 1 : 0)) ** 2, 0);
    }
  }
  if (s.n) s.model.brier /= s.n;
  if (s.market.n) s.market.brier /= s.market.n;
  return s;
}

// ---------- Réglages ----------
async function renderSettings() {
  setHeader('Réglages', false);
  let d = null; try { d = await getData('matches.json', true); } catch {}
  const q = (d && d.quota) || {};
  view.innerHTML = `
    <div class="card"><h3>Limite de mise mensuelle</h3>
      <div class="row"><input id="limit" inputmode="decimal" placeholder="ex. 100" value="${prefs.monthlyLimit || ''}"><button class="btn primary" id="saveLimit">OK</button></div>
      <p class="muted small">Alerte à 80 % et au dépassement. Vide = aucune limite.</p></div>
    <div class="card"><h3>Données</h3>
      <p>Dernière mise à jour automatique : <b>${d && d.updatedAt ? fmtDT(d.updatedAt) : 'indisponible'}</b> (toutes les 2 h)</p>
      <p>Crédits The Odds API restants ce mois : <b>${q.oddsRemaining != null ? q.oddsRemaining : 'indisponible'}</b></p>
      ${d && d.errors && d.errors.length ? d.errors.map(e => `<div class="notice bad small">${esc(e)}</div>`).join('') : ''}
      <p class="muted small">Sources gratuites : football-data.org (matchs, classement, face-à-face) et The Odds API (${esc(((d && d.bookmakers) || []).join(', '))}).</p></div>
    <div class="card"><h3>Sauvegarde du journal</h3>
      <p class="small muted">Ton journal et tes favoris sont stockés sur cet appareil uniquement. Exporte-les de temps en temps.</p>
      <div class="row"><button class="btn" id="exp">Exporter</button><label class="btn" style="text-align:center">Importer<input type="file" id="imp" accept="application/json" hidden></label></div></div>
    <div class="card"><h3>Jeu responsable</h3><p class="small">Les jeux d'argent comportent des risques : endettement, dépendance… Joueurs Info Service : 09 74 75 13 13 (appel non surtaxé). Interdit aux mineurs.</p></div>`;
  $('#saveLimit').onclick = async () => { await savePrefs({ monthlyLimit: parseFloat($('#limit').value.replace(',', '.')) || 0 }); toast('Limite enregistrée'); };
  $('#exp').onclick = () => {
    const blob = new Blob([JSON.stringify({ bets: getBets(), prefs }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `pronofoot-sauvegarde-${dayKey(Date.now())}.json`; a.click();
  };
  $('#imp').onchange = async (e) => {
    try {
      const j = JSON.parse(await e.target.files[0].text());
      if (!Array.isArray(j.bets)) throw new Error('Fichier invalide');
      if (!confirm(`Remplacer le journal actuel par ${j.bets.length} pari(s) ?`)) return;
      saveBets(j.bets); if (j.prefs) { prefs = { ...prefs, ...j.prefs }; LS.set('prefs', prefs); }
      toast('Sauvegarde importée'); renderSettings();
    } catch (err) { toast(err.message); }
  };
}

// ---------- Démarrage ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
loadPrefs().then(() => route());
// Logo introuvable : on le masque proprement
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
