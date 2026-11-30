'use strict';
// Sonde : vérifie ce que renvoie ESPN pour chaque compétition (structure, compos, blessés).
const fs = require('fs');
const LEAGUES = ['fra.1', 'eng.1', 'esp.1', 'ger.1', 'ita.1', 'tur.1', 'uefa.champions', 'uefa.europa', 'uefa.europa.conf'];
const B = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const shape = (o, d = 0) => {
  if (Array.isArray(o)) return o.length ? [shape(o[0], d + 1), `len=${o.length}`] : [];
  if (o && typeof o === 'object') { if (d > 3) return '{…}'; const r = {}; for (const k of Object.keys(o).slice(0, 40)) r[k] = shape(o[k], d + 1); return r; }
  return typeof o === 'string' ? o.slice(0, 40) : o;
};
async function get(url) {
  try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, j, len: t.length }; }
  catch (e) { return { status: 'ERR ' + e.message }; }
}
(async () => {
  const out = {};
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const now = new Date();
  for (const lg of LEAGUES) {
    const o = out[lg] = {};
    o.variants = {};
    let sb = { j: null };
    for (const [k, q] of Object.entries({ plain: '', day: `?dates=${ymd(now)}`, r7: `?dates=${ymd(new Date(now - 7 * 864e5))}-${ymd(new Date(+now + 7 * 864e5))}`, r7l100: `?dates=${ymd(new Date(now - 7 * 864e5))}-${ymd(new Date(+now + 7 * 864e5))}&limit=100`, r60l300: `?dates=${ymd(new Date(now - 60 * 864e5))}-${ymd(now)}&limit=300`, r150l200: `?dates=${ymd(new Date(now - 150 * 864e5))}-${ymd(now)}&limit=200` })) {
      const r = await get(`${B}/${lg}/scoreboard${q}`);
      o.variants[k] = { status: r.status, events: r.j && r.j.events && r.j.events.length, err: r.status !== 200 && r.j ? JSON.stringify(r.j).slice(0, 150) : undefined };
      if (k === 'r7l100' && r.j && r.j.events) sb = r;
      else if (k === 'r7' && r.j && r.j.events && !sb.j) sb = r;
    }
    const evs = (sb.j && sb.j.events) || [];
    if (lg === 'eng.1' || lg === 'uefa.champions') o.eventShape = shape(evs[0]);
    const past = evs.filter(e => e.status && e.status.type && e.status.type.completed);
    const fut = evs.filter(e => e.status && e.status.type && e.status.type.state === 'pre');
    if (past[0]) {
      const s = await get(`${B}/${lg}/summary?event=${past[0].id}`);
      o.summaryPastKeys = s.j && Object.keys(s.j);
      const ro = s.j && s.j.rosters;
      o.rosterSample = ro && ro.map(t => ({ homeAway: t.homeAway, formation: t.formation, n: t.roster && t.roster.length, starters: t.roster && t.roster.filter(p => p.starter).length, p0: shape(t.roster && t.roster[0]) }));
      if (lg === 'eng.1') { o.summaryShape = shape(s.j); o.injuriesPast = s.j && s.j.injuries; }
    }
    if (fut[0]) {
      const s = await get(`${B}/${lg}/summary?event=${fut[0].id}`);
      o.summaryFutureKeys = s.j && Object.keys(s.j);
      o.injuriesFuture = s.j && s.j.injuries && shape(s.j.injuries);
      o.rostersFuture = s.j && s.j.rosters && s.j.rosters.map(t => t.roster && t.roster.length);
      const tid = fut[0].competitions[0].competitors[0].team.id;
      const inj1 = await get(`${B}/${lg}/teams/${tid}/injuries`);
      o.teamInjuriesSite = { status: inj1.status, shape: shape(inj1.j) };
      const inj2 = await get(`https://sports.core.api.espn.com/v2/sports/soccer/leagues/${lg}/teams/${tid}/injuries`);
      o.teamInjuriesCore = { status: inj2.status, shape: shape(inj2.j) };
      const tm = await get(`${B}/${lg}/teams/${tid}?enable=roster,injuries`);
      o.teamRosterInj = { status: tm.status, keys: tm.j && tm.j.team && Object.keys(tm.j.team), athlete0: tm.j && tm.j.team && tm.j.team.athletes && shape(tm.j.team.athletes[0]) };
    }
    const st = await get(`https://site.api.espn.com/apis/v2/sports/soccer/${lg}/standings`);
    o.standings = { status: st.status, shape: lg === 'eng.1' ? shape(st.j) : (st.j && Object.keys(st.j)) };
  }
  fs.mkdirSync('probe', { recursive: true });
  fs.writeFileSync('probe/espn.json', JSON.stringify(out, null, 1));
  console.log('ok');
})();
