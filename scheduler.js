'use strict';
// Tâches de fond : alertes compositions, pré-calcul des prédictions, résolution de l'historique.
const service = require('./service');
const store = require('./store');
const push = require('./push');
const config = require('./config');

async function lineupAlerts() {
  const prefs = store.load('prefs', {});
  const alerts = prefs.alerts || {}; // fixtureId -> true
  const favTeams = new Set((prefs.favTeams || []).map(Number));
  const notified = store.load('notified', {});
  const now = Date.now();
  const targets = new Map();

  // Matchs explicitement suivis
  for (const id of Object.keys(alerts)) if (alerts[id]) targets.set(+id, null);
  // Matchs des équipes favorites (si l'option est active)
  if (prefs.autoAlertFavTeams !== false && favTeams.size) {
    for (const league of config.leagues) {
      const fx = await service.leagueFixtures(league);
      for (const f of fx.fixtures || []) if (favTeams.has(f.home.id) || favTeams.has(f.away.id)) targets.set(f.id, f);
    }
  }
  for (const [id, f0] of targets) {
    if (notified[id]) continue;
    const f = f0 || (await service.fixtureById(id)).fixture;
    if (!f) continue;
    const dt = f.ts - now;
    if (dt > 100 * 60e3 || dt < -15 * 60e3) continue; // fenêtre H-100 min → H+15 min
    const lu = await service.lineups(f);
    if (lu.available) {
      const sum = lu.teams.map(t => `${t.name} (${t.formation || '?'})`).join(' – ');
      const sent = await push.sendAll({ title: `Compos publiées : ${f.home.name} – ${f.away.name}`, body: sum, url: `/#/match/${id}` });
      notified[id] = Date.now();
      store.save('notified', notified);
      console.log(`alerte compo ${id} envoyée à ${sent} appareil(s)`);
    }
  }
}

function safe(name, fn) {
  return async () => { try { await fn(); } catch (e) { console.error(`[scheduler] ${name}:`, e.message); } };
}

function start() {
  const la = safe('compos', lineupAlerts);
  const sn = safe('prédictions', service.snapshotForUpcoming);
  const rp = safe('historique', service.resolvePredictions);
  setInterval(la, 3 * 60e3);
  setInterval(sn, 60 * 60e3);
  setInterval(rp, 60 * 60e3);
  setTimeout(() => { sn(); rp(); }, 15e3);
  console.log('Planificateur démarré');
}

module.exports = { start, lineupAlerts };
