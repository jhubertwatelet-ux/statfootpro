'use strict';
// Cache persistant avec TTL + déduplication des requêtes simultanées.
const store = require('./store');

const inflight = new Map();
let cache = store.load('cache', {});

// Nettoyage des entrées très anciennes (> 7 jours) au démarrage
const now0 = Date.now();
for (const k of Object.keys(cache)) if (now0 - cache[k].t > 7 * 864e5) delete cache[k];

/**
 * Renvoie la valeur en cache si elle a moins de ttlMin minutes, sinon exécute fn().
 * En cas d'échec de fn(), renvoie la dernière valeur connue (marquée stale) si elle existe.
 */
async function cached(key, ttlMin, fn) {
  const e = cache[key];
  if (e && Date.now() - e.t < ttlMin * 60e3) return { ...e.v, _cachedAt: e.t };
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const v = await fn();
      if (v && !v.error) { cache[key] = { t: Date.now(), v }; store.save('cache', cache); }
      else if (e) return { ...e.v, _cachedAt: e.t, _stale: true, _lastError: v && v.error };
      return { ...v, _cachedAt: Date.now() };
    } catch (err) {
      if (e) return { ...e.v, _cachedAt: e.t, _stale: true, _lastError: String(err.message || err) };
      return { error: String(err.message || err) };
    } finally { inflight.delete(key); }
  })();
  inflight.set(key, p);
  return p;
}

function peek(key) { return cache[key] ? cache[key].v : undefined; }
function invalidate(key) { delete cache[key]; store.save('cache', cache); }

module.exports = { cached, peek, invalidate };
