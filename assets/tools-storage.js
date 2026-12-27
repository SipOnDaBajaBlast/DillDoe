// Fun Stuff storage panel: shows how much room DillDoe uses in this browser and lets the
// player clear the shared game-download cache without touching saved games.
(function () {
  'use strict';

  var CACHE_PREFIX = 'dilldoe-game-files';
  var panel = document.querySelector('[data-storage-panel]');
  if (!panel) return;

  var summary = panel.querySelector('[data-storage-summary]');
  var bar = panel.querySelector('[data-storage-bar]');
  var detail = panel.querySelector('[data-storage-detail]');
  var status = panel.querySelector('[data-storage-status]');
  var refreshButton = panel.querySelector('[data-storage-refresh]');
  var clearButton = panel.querySelector('[data-storage-clear]');

  function formatBytes(bytes) {
    var value = Number(bytes);
    if (!isFinite(value) || value <= 0) return '0 MB';
    if (value < 1024) return Math.round(value) + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var index = -1;
    do { value /= 1024; index++; } while (value >= 1024 && index < units.length - 1);
    return value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2) + ' ' + units[index];
  }

  function setStatus(message, error) {
    if (!status) return;
    status.textContent = message || '';
    status.classList.toggle('is-error', Boolean(error));
  }

  async function gameCaches() {
    if (!window.caches || !caches.keys) return null;
    var names = (await caches.keys()).filter(function (name) { return name.indexOf(CACHE_PREFIX) === 0; });
    var entries = 0;
    for (var i = 0; i < names.length; i++) {
      try {
        var cache = await caches.open(names[i]);
        entries += (await cache.keys()).length;
      } catch (error) { /* a cache that vanished or is blocked has nothing to count */ }
    }
    return { names: names, entries: entries };
  }

  async function refresh(keepStatus) {
    if (!keepStatus) setStatus('');
    if (refreshButton) refreshButton.disabled = true;

    var estimate = null;
    if (navigator.storage && navigator.storage.estimate) {
      try { estimate = await navigator.storage.estimate(); } catch (error) { estimate = null; }
    }
    var persisted = null;
    if (navigator.storage && navigator.storage.persisted) {
      try { persisted = await navigator.storage.persisted(); } catch (error) { persisted = null; }
    }
    var cachesInfo = null;
    try { cachesInfo = await gameCaches(); } catch (error) { cachesInfo = null; }

    var parts = [];
    if (estimate && isFinite(estimate.usage) && isFinite(estimate.quota) && estimate.quota > 0) {
      var used = Math.max(0, Number(estimate.usage));
      var total = Number(estimate.quota);
      var percent = Math.min(100, (used / total) * 100);
      if (summary) {
        summary.textContent = 'This site is using about ' + formatBytes(used) + ' of the ' + formatBytes(total) + ' this browser allows (' + (percent < 0.1 && used > 0 ? '<0.1' : percent.toFixed(percent < 10 ? 1 : 0)) + '%).';
      }
      if (bar) bar.style.width = (used > 0 ? Math.max(1.5, percent) : 0) + '%';
    } else {
      if (summary) summary.textContent = 'This browser does not report storage use here, so the total space remains unknown.';
      if (bar) bar.style.width = '0%';
      parts.push('Your browser can still clear downloaded game files below.');
    }

    if (persisted === true) parts.push('Storage is marked persistent, so the browser keeps it when space runs low.');
    else if (persisted === false) parts.push('The browser can clear this space later if the device runs low on storage.');

    if (cachesInfo) {
      if (cachesInfo.names.length === 0) parts.push('No shared game-download cache files are stored right now. Individual games may still keep saves or other data in browser storage.');
      else {
        parts.push(cachesInfo.entries + ' file' + (cachesInfo.entries === 1 ? '' : 's') + ' kept in the shared game-download cache for faster visits.');
        parts.push('Clearing the download cache leaves game saves and browser settings alone; big games simply download again next time.');
      }
    } else {
      parts.push('This browser does not offer Cache Storage, so the DillDoe shared download cache cannot be cleared here. Individual games may still keep saves or other data in browser storage.');
    }
    if (detail) detail.textContent = parts.join(' ');

    if (clearButton) {
      var canClear = Boolean(cachesInfo && cachesInfo.names.length && window.caches && caches.delete);
      clearButton.disabled = !canClear;
    }
    if (refreshButton) refreshButton.disabled = false;
  }

  async function clearDownloads() {
    if (!window.caches || !caches.keys) return;
    var cachesInfo;
    try { cachesInfo = await gameCaches(); } catch (error) { cachesInfo = null; }
    if (!cachesInfo || !cachesInfo.names.length) {
      setStatus('There are no downloaded game files to clear.');
      await refresh(true);
      return;
    }
    var message = 'Clear the DillDoe game download cache?\n\n' +
      cachesInfo.entries + ' cached file' + (cachesInfo.entries === 1 ? '' : 's') + ' will be removed from this browser. ' +
      'Game saves and individual games\' own browser data stay, and big games will download again the next time you play them.';
    if (!window.confirm(message)) {
      setStatus('Nothing was cleared.');
      return;
    }
    if (clearButton) clearButton.disabled = true;
    setStatus('Clearing downloaded game files…');
    var removed = 0;
    var failed = 0;
    for (var i = 0; i < cachesInfo.names.length; i++) {
      try {
        if (await caches.delete(cachesInfo.names[i])) removed++;
      } catch (error) { failed++; }
    }
    await refresh(true);
    if (failed) setStatus('Cleared ' + removed + ' cache' + (removed === 1 ? '' : 's') + ', but ' + failed + ' could not be removed. Close other DillDoe tabs and try again.', true);
    else setStatus('Cleared the game download cache (' + removed + ' cache' + (removed === 1 ? '' : 's') + '). Saves are untouched.');
  }

  if (refreshButton) refreshButton.addEventListener('click', function () { refresh(); });
  if (clearButton) clearButton.addEventListener('click', clearDownloads);

  refresh();
})();
