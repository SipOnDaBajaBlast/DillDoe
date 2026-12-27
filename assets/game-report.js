// Shared "Not loading?" report control for game guides and top-level game wrappers.
// It mirrors the report dialog on play pages and reads the game from the script tag:
//   <script src="/assets/game-report.js?v=1" data-game="Slug" data-title="Title" defer></script>
// On guides the page supplies a [data-game-report-open] button. Add data-floating on
// wrappers without such a button to get a small corner button instead.
(function () {
  var script = document.currentScript || document.querySelector('script[src*="/assets/game-report.js"]');
  if (!script || !window.fetch || typeof window.HTMLDialogElement !== 'function') return;
  var game = script.getAttribute('data-game') || '';
  var title = script.getAttribute('data-title') || '';
  var floating = script.hasAttribute('data-floating');
  if (!game) return;

  function init() {
    if (document.getElementById('game-report-dialog')) return;
    var buttons = Array.prototype.slice.call(document.querySelectorAll('[data-game-report-open]'));
    if (!buttons.length && floating) {
      var fab = document.createElement('button');
      fab.type = 'button';
      fab.className = 'dd-report-fab';
      fab.setAttribute('data-game-report-open', '');
      fab.textContent = 'Not loading?';
      document.body.appendChild(fab);
      buttons.push(fab);
    }
    if (!buttons.length) return;

    // Guides already load the dialog styles from game-guide.css. Wrappers do not, so give them a matching set.
    if (!document.body.classList.contains('guide-page')) {
      var style = document.createElement('style');
      style.id = 'game-report-widget-style';
      style.textContent =
        '.report-dialog{width:min(100% - 32px,480px);max-height:calc(100vh - 32px);margin:auto;padding:0;overflow:auto;background:#101a2b;color:#e8eef8;border:1px solid #ffffff33;border-radius:14px;box-shadow:0 26px 70px rgba(0,0,0,.55);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
        '.report-dialog::backdrop{background:rgba(3,8,15,.68)}' +
        '.report-form{display:flex;flex-direction:column;gap:12px;padding:22px 22px 18px}' +
        '.report-form h2{margin:0;color:#fff;font-size:24px;line-height:1.1}' +
        '.report-form>p{margin:0;color:#b7c3d6;font-size:13.5px;line-height:1.55}' +
        '.report-form fieldset{display:flex;flex-direction:column;gap:8px;margin:0;padding:12px 14px;background:#0b1320;border:1px solid #ffffff26;border-radius:10px}' +
        '.report-form legend{padding:0 6px;color:#9fb0c8;font-size:10.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase}' +
        '.report-form label{display:flex;align-items:flex-start;gap:9px;color:#e8eef8;font-size:13.5px;line-height:1.4;cursor:pointer}' +
        '.report-form input[type="radio"]{margin:2px 0 0;flex-shrink:0;accent-color:#4da3ff}' +
        '.report-form .report-details{flex-direction:column;gap:6px;font-weight:600}' +
        '.report-details span{color:#9fb0c8;font-size:12px;font-weight:500}' +
        '.report-details textarea{width:100%;min-height:78px;resize:vertical;padding:9px 11px;background:#0b1320;color:#fff;border:1px solid #ffffff33;border-radius:9px;font:500 13.5px/1.45 system-ui,sans-serif}' +
        '.report-status{min-height:1.4em;margin:0;color:#b7c3d6;font-size:12.5px}' +
        '.report-status.is-error{color:#ff8f8f}.report-status.is-ok{color:#63d4a1}' +
        '.report-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}' +
        '.report-actions button{min-height:38px;padding:8px 16px;border-radius:9px;border:1px solid #ffffff40;background:#1c2a40;color:#fff;font:600 13.5px system-ui,sans-serif;cursor:pointer}' +
        '.report-actions .btn-primary{background:#2f7fd6;border-color:#2f7fd6}' +
        '.report-actions button:disabled{opacity:.6;cursor:default}' +
        '.dd-report-fab{position:fixed;right:12px;bottom:12px;z-index:2147483000;padding:9px 14px;border-radius:999px;border:1px solid #ffffff55;background:#101722e6;color:#fff;font:600 13px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.4)}' +
        '.dd-report-fab:hover{background:#1a2740f2}' +
        '@media (max-width:520px){.report-form{padding:18px 14px 14px}.report-form h2{font-size:21px}.report-actions{flex-direction:column-reverse}}';
      document.head.appendChild(style);
    }

    var dialog = document.createElement('dialog');
    dialog.className = 'report-dialog';
    dialog.id = 'game-report-dialog';
    dialog.setAttribute('aria-labelledby', 'game-report-title');
    dialog.innerHTML =
      '<form class="report-form" id="game-report-form">' +
        '<h2 id="game-report-title">Game not loading?</h2>' +
        '<p>Tell us what happened with <span data-report-title></span>. Your report goes straight to the site owner.</p>' +
        '<fieldset><legend>What went wrong?</legend>' +
          '<label><input type="radio" name="problem" value="not-loading" checked> The game page or game did not load</label>' +
          '<label><input type="radio" name="problem" value="stuck-loading"> It stuck on the loading screen</label>' +
          '<label><input type="radio" name="problem" value="controls"> Controls, sound or fullscreen did not work</label>' +
          '<label><input type="radio" name="problem" value="other"> Something else</label>' +
        '</fieldset>' +
        '<label class="report-details">Details (optional)<span>What happened? Up to 300 characters.</span>' +
          '<textarea name="details" maxlength="300" rows="3" placeholder="For example: stuck at 40% for ten minutes"></textarea></label>' +
        '<p class="report-status" role="status" aria-live="polite" id="game-report-status"></p>' +
        '<div class="report-actions">' +
          '<button type="button" class="btn btn-ghost" id="game-report-cancel">Cancel</button>' +
          '<button type="submit" class="btn btn-primary" id="game-report-send">Send report</button>' +
        '</div>' +
      '</form>';
    dialog.querySelector('[data-report-title]').textContent = title || game;
    document.body.appendChild(dialog);

    var form = dialog.querySelector('#game-report-form');
    var status = dialog.querySelector('#game-report-status');
    var send = dialog.querySelector('#game-report-send');
    var cancel = dialog.querySelector('#game-report-cancel');
    var closeTimer = 0;
    function clearCloseTimer() { if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; } }
    function setStatus(text, kind) {
      status.textContent = text || '';
      status.classList.toggle('is-error', kind === 'error');
      status.classList.toggle('is-ok', kind === 'ok');
    }
    buttons.forEach(function (button) {
      button.addEventListener('click', function () {
        clearCloseTimer();
        form.reset();
        setStatus('');
        dialog.showModal();
        var checked = form.querySelector('input[name="problem"]:checked');
        if (checked) checked.focus();
      });
    });
    cancel.addEventListener('click', function () { clearCloseTimer(); dialog.close(); });
    dialog.addEventListener('click', function (event) { if (event.target === dialog) { clearCloseTimer(); dialog.close(); } });
    dialog.addEventListener('close', clearCloseTimer);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (send.disabled) return;
      var data = new FormData(form);
      var payload = {
        game: game,
        title: title || game,
        problem: String(data.get('problem') || 'not-loading'),
        details: String(data.get('details') || '').trim().slice(0, 300)
      };
      send.disabled = true;
      setStatus('Sending report…');
      fetch('/api/player/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), credentials: 'same-origin' })
        .then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (body) { return { ok: response.ok, body: body }; });
        })
        .then(function (result) {
          if (!result.ok) throw new Error(result.body && result.body.error ? result.body.error : 'The report could not be sent.');
          setStatus('Thanks — your report was sent. We will take a look.', 'ok');
          form.reset();
          clearCloseTimer();
          closeTimer = setTimeout(function () { closeTimer = 0; if (dialog.open) dialog.close(); }, 1800);
        })
        .catch(function (error) {
          setStatus((error && error.message) || 'Could not send the report. Check your connection and try again.', 'error');
        })
        .finally(function () { send.disabled = false; });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
