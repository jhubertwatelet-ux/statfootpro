'use strict';
// Clients API-Football (v3) et The Odds API (v4). Les clés ne quittent jamais le serveur.
const config = require('./config');
const store = require('./store');

const quota = store.load('quota', { apiFootball: {}, odds: {} });

const AF_BASE = 'https://v3.football.api-sports.io';
const ODDS_BASE = 'https://api.the-odds-api.com/v4';

async function apiFootball(endpoint, params = {}) {
  if (!config.apiFootballKey) return { error: 'Clé API-Football absente (API_FOOTBALL_KEY)' };
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${AF_BASE}/${endpoint}${qs ? '?' + qs : ''}`, {
    headers: { 'x-apisports-key': config.apiFootballKey },
  });
  const rem = res.headers.get('x-ratelimit-requests-remaining');
  const lim = res.headers.get('x-ratelimit-requests-limit');
  if (rem !== null) {
    quota.apiFootball = { remainingToday: +rem, limitPerDay: lim !== null ? +lim : undefined, at: Date.now() };
    store.save('quota', quota);
  }
  if (!res.ok) return { error: `API-Football HTTP ${res.status}` };
  const j = await res.json();
  const errs = j.errors && (Array.isArray(j.errors) ? j.errors : Object.values(j.errors));
  if (errs && errs.length) return { error: 'API-Football : ' + errs.join(' ; ') };
  return { response: j.response || [] };
}

async function oddsApi(pathname, params = {}) {
  if (!config.oddsApiKey) return { error: 'Clé The Odds API absente (ODDS_API_KEY)' };
  const qs = new URLSearchParams({ apiKey: config.oddsApiKey, ...params }).toString();
  const res = await fetch(`${ODDS_BASE}${pathname}?${qs}`);
  const rem = res.headers.get('x-requests-remaining');
  if (rem !== null) {
    quota.odds = {
      remaining: +rem,
      used: +(res.headers.get('x-requests-used') || 0),
      last: +(res.headers.get('x-requests-last') || 0),
      at: Date.now(),
    };
    store.save('quota', quota);
  }
  let j = null;
  try { j = await res.json(); } catch { /* ignore */ }
  if (!res.ok) return { error: `The Odds API HTTP ${res.status}${j && j.message ? ' : ' + j.message : ''}` };
  return { data: j };
}

module.exports = { apiFootball, oddsApi, quota };
