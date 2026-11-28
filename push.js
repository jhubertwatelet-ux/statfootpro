'use strict';
// Notifications Web Push (VAPID). Clés générées au premier démarrage et conservées dans DATA_DIR.
const webpush = require('web-push');
const config = require('./config');
const store = require('./store');

let vapid = store.load('vapid', null);
if (!vapid) { vapid = webpush.generateVAPIDKeys(); store.save('vapid', vapid); store.flushAll(); }
webpush.setVapidDetails(config.pushContact, vapid.publicKey, vapid.privateKey);

function subs() { return store.load('pushSubs', []); }

function addSub(sub) {
  if (!sub || !sub.endpoint) return false;
  const list = subs().filter(s => s.endpoint !== sub.endpoint);
  list.push(sub);
  store.save('pushSubs', list);
  return true;
}

async function sendAll(payload) {
  const list = subs();
  const keep = [];
  let sent = 0;
  for (const s of list) {
    try { await webpush.sendNotification(s, JSON.stringify(payload), { TTL: 3600 }); keep.push(s); sent++; }
    catch (e) { if (e.statusCode !== 404 && e.statusCode !== 410) keep.push(s); else console.log('push: abonnement expiré supprimé'); }
  }
  if (keep.length !== list.length) store.save('pushSubs', keep);
  return sent;
}

module.exports = { publicKey: vapid.publicKey, addSub, sendAll, count: () => subs().length };
