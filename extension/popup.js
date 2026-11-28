const DEFAULT_URL = 'https://jhubertwatelet-ux.github.io/statfootpro/';
const $ = (s) => document.querySelector(s);
chrome.storage.sync.get({ url: DEFAULT_URL }, ({ url }) => { $('#url').value = url; });
$('#save').onclick = () => chrome.storage.sync.set({ url: $('#url').value.trim() }, () => { $('#save').textContent = 'Enregistré ✓'; });
$('#open').onclick = () => {
  const url = $('#url').value.trim();
  if (!/^https:\/\//.test(url)) { $('#url').focus(); $('#url').style.borderColor = '#f87171'; return; }
  chrome.storage.sync.set({ url });
  chrome.tabs.create({ url });
  window.close();
};
