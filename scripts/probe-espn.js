'use strict';
// Sonde 3 : compos, blessés, calendrier d'équipe (ESPN)
const fs = require('fs');
const LEAGUES = ['eng.1', 'ger.1', 'uefa.champions', 'tur.1'];
const B = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const shape = (o, d = 0) => {
  if (Array.isArray(o)) return o.length ? [shape(o[0], d + 1), `len=${o.length}`] : [];
  if (o && typeof o === 'object') { if (d > 4) return '{…}'; const r = {}; for (const k of Object.keys(o).slice(0, 45)) r[k] = shape(o[k], d + 1); return r; }
  return typeof o === 'string' ? o.slice(0, 50) : o;
};
async function get(url) {
  try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { status: r.status, j }; }
  catch (e) { return { status: 'ERR ' + e.message }; }
}
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
(async () => {
  const out = {};
  for (const lg of LEAGUES) {
    const o = out[lg] = {};
    let past = null;
    for (let i = 1; i <= 10 && !past; i++) {
      const r = await get(`${B}/${lg}/scoreboard?dates=${ymd(new Date(Date.now() - i * 864e5))}`);
      past = r.j && r.j.events && r.j.events.find(e => e.status.type.completed);
    }
    const plain = await get(`${B}/${lg}/scoreboard`);
    const fut = plain.j && plain.j.events && plain.j.events.find(e => e.status.type.state === 'pre');
    if (lg === 'eng.1') { o.eventShape = shape(past || fut); o.scoreboardTop = shape(plain.j && { leagues: plain.j.leagues, season: plain.j.season, day: plain.j.day }); }
    if (past) {
      const s = await get(`${B}/${lg}/summary?event=${past.id}`);
      o.pastKeys = s.j && Object.keys(s.j);
      o.pastRosters = s.j && s.j.rosters && s.j.rosters.map(t => ({ homeAway: t.homeAway, formation: t.formation, n: t.roster && t.roster.length, starters: t.roster && t.roster.filter(p => p.starter).length }));
      if (lg === 'eng.1') { o.rosterTeamShape = shape(s.j && s.j.rosters && s.j.rosters[0]); o.h2hShape = shape(s.j && s.j.headToHeadGames); o.formShape = shape(s.j && s.j.boxscore && s.j.boxscore.form); o.injPast = shape(s.j && s.j.injuries); }
    }
    if (fut) {
      o.futDate = fut.date;
      const s = await get(`${B}/${lg}/summary?event=${fut.id}`);
      o.futKeys = s.j && Object.keys(s.j);
      o.futInjuries = shape(s.j && s.j.injuries);
      o.futRosters = s.j && s.j.rosters && s.j.rosters.map(t => t.roster && t.roster.length);
      o.futH2H = s.j && s.j.headToHeadGames && shape(s.j.headToHeadGames);
      o.futForm = s.j && s.j.boxscore && shape(s.j.boxscore.form);
      const tid = fut.competitions[0].competitors[0].team.id;
      const sch = await get(`${B}/${lg}/teams/${tid}/schedule`);
      o.teamSchedule = { status: sch.status, n: sch.j && sch.j.events && sch.j.events.length, ev0: lg === 'eng.1' ? shape(sch.j && sch.j.events && sch.j.events[0]) : undefined };
      const sch2 = await get(`${B}/all/teams/${tid}/schedule`);
      o.teamScheduleAll = { status: sch2.status, n: sch2.j && sch2.j.events && sch2.j.events.length };
      const inj = await get(`https://sports.core.api.espn.com/v2/sports/soccer/leagues/${lg}/teams/${tid}/injuries`);
      o.coreInjuries = { status: inj.status, shape: shape(inj.j) };
      const tm = await get(`${B}/${lg}/teams/${tid}/roster`);
      o.teamRoster = { status: tm.status, athlete0: shape(tm.j && tm.j.athletes && tm.j.athletes[0]) };
    }
  }
  fs.mkdirSync('probe', { recursive: true });
  fs.writeFileSync('probe/espn3.json', JSON.stringify(out, null, 1));
})();
